//! Gestión de turnos de caja, movimientos manuales, arqueo por billetes ARS y cierre ciego.
//!
//! **Invariante `FIN-01` (cero doble descuento)**:
//! Las devoluciones en efectivo se registran UNA sola vez como movimiento de egreso
//! (`tipo = 'devolucion'`) en `movimientos_caja`. `calcular_totales_turno` jamás vuelve
//! a restarlas sobre `ventas_efectivo_caja`.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::{ahora_local_iso, hoy_ar_naive, parsear_fecha_prefijo};
use crate::core::validacion::validar_texto_obligatorio;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

/// Subtotal recaudado en el turno para un medio de pago.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TotalPorMedio {
    /// Código del medio de pago.
    pub medio_codigo: String,
    /// Nombre visible del medio de pago.
    pub medio_nombre: String,
    /// `true` si ingresa dinero físico al cajón.
    pub impacta_caja_fisica: bool,
    /// Total recaudado por ventas válidas del turno (`None` si arqueo ciego oculta efectivo).
    pub monto_centavos: Option<i64>,
    /// Cantidad de pagos registrados con este medio (`None` en snapshots previos sin este conteo).
    #[serde(default)]
    pub cantidad_pagos: Option<i64>,
}

/// Resumen contable calculado o congelado (snapshot) de un turno de caja.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TotalesTurno {
    /// Cantidad de ventas válidas del turno.
    pub cantidad_ventas: i64,
    /// Cantidad de ventas anuladas del turno.
    pub cantidad_anuladas: i64,
    /// Ventas totales netas del turno por medio de pago.
    pub por_medio: Vec<TotalPorMedio>,
    /// Total de ventas que ingresaron efectivo físico (`None` en arqueo ciego sin permiso).
    pub ventas_efectivo_centavos: Option<i64>,
    /// Ingresos manuales (`None` en arqueo ciego sin permiso).
    pub ingresos_centavos: Option<i64>,
    /// Cobros de cuenta corriente en efectivo (`None` en arqueo ciego sin permiso).
    pub cobros_fiado_centavos: Option<i64>,
    /// Egresos, retiros, anulaciones y devoluciones (`None` en arqueo ciego sin permiso).
    pub egresos_centavos: Option<i64>,
    /// Desglose informativo de devoluciones en efectivo incluidas dentro de `egresos_centavos`
    /// (NO restar dos veces). `None` en arqueo ciego sin permiso o snapshots previos.
    #[serde(default)]
    pub devoluciones_efectivo_centavos: Option<i64>,
    /// Saldo teórico esperado en cajón (`None` cuando aplica arqueo ciego sin permiso).
    pub esperado_visible_centavos: Option<i64>,
}

/// Movimiento de caja individual.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovimientoCaja {
    /// Identificador único.
    pub id: i64,
    /// Turno asociado.
    pub turno_id: i64,
    /// Fecha y hora local.
    pub fecha: String,
    /// Tipo (`ingreso`, `egreso`, `retiro`, `cobro_fiado`, `devolucion`, `anulacion`).
    pub tipo: String,
    /// Concepto o descripción.
    pub concepto: String,
    /// Monto en centavos (`None` en arqueo ciego sin permiso `cash.view_expected`).
    pub monto_centavos: Option<i64>,
    /// Tipo de entidad referenciada (opcional).
    pub referencia_tipo: String,
    /// ID de referencia exacto (opcional).
    pub referencia_id: Option<i64>,
    /// `true` si el movimiento fue anulado.
    pub anulado: bool,
}

/// Turno de caja completo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TurnoCaja {
    /// Identificador único.
    pub id: i64,
    /// Caja física asignada.
    pub caja_id: i64,
    /// Nombre del usuario que abrió el turno.
    #[serde(default)]
    pub usuario_nombre: String,
    /// Fecha de apertura.
    pub abierto_en: String,
    /// Fecha de cierre (si corresponde).
    pub cerrado_en: Option<String>,
    /// Fondo inicial en centavos.
    pub fondo_inicial_centavos: i64,
    /// Saldo esperado congelado al cerrar (o `None` si está en arqueo ciego).
    pub esperado_centavos: Option<i64>,
    /// Efectivo contado al cerrar.
    pub contado_centavos: i64,
    /// Diferencia (`contado - esperado`).
    pub diferencia_centavos: Option<i64>,
    /// Detalle JSON de denominaciones contadas.
    pub arqueo_denominaciones_json: String,
    /// Nota de apertura.
    pub nota_apertura: String,
    /// Nota de cierre.
    pub nota_cierre: String,
    /// `true` si el turno sigue abierto.
    pub abierto: bool,
    /// `true` si el turno sigue abierto y fue abierto en una fecha AR anterior a hoy.
    pub es_turno_dia_anterior: bool,
    /// Totales del turno.
    pub totales: TotalesTurno,
    /// Movimientos del turno.
    pub movimientos: Vec<MovimientoCaja>,
}

/// Entrada para abrir un nuevo turno de caja.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaAbrirTurno {
    /// Fondo inicial en centavos (`>= 0`).
    pub fondo_inicial_centavos: i64,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
}

/// Entrada para registrar un movimiento manual de caja.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaMovimientoCaja {
    /// Tipo permitido (`ingreso`, `egreso`, `retiro`).
    pub tipo: String,
    /// Concepto descriptivo.
    pub concepto: String,
    /// Monto en centavos (`> 0`).
    pub monto_centavos: i64,
}

/// Conteo de billetes/monedas por valor nominal para arqueo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConteoDenominacion {
    /// Valor unitario en centavos.
    pub valor_centavos: i64,
    /// Cantidad de billetes/monedas contados.
    pub cantidad: i64,
}

/// Entrada para cerrar el turno de caja activo.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaCerrarTurno {
    /// Monto contado manual (se usa si `denominaciones` viene vacío).
    pub contado_centavos: Option<i64>,
    /// Conteo opcional por denominación de billete/moneda.
    #[serde(default)]
    pub denominaciones: Vec<ConteoDenominacion>,
    /// Nota de cierre opcional.
    #[serde(default)]
    pub nota_cierre: String,
}

fn es_arqueo_ciego(conn: &Connection) -> bool {
    // Fail-closed: ante error, clave ausente o valor corrupto se asume arqueo ciego.
    let res = conn
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = 'arqueo_ciego'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional();
    match res {
        Ok(Some(v)) => v.trim() != "0",
        Ok(None) | Err(_) => true,
    }
}

/// Devuelve el ID del turno abierto actualmente (si existe).
pub fn obtener_turno_activo_id(conn: &Connection) -> Result<Option<i64>, ErrorMostrador> {
    conn.query_row(
        "SELECT id FROM turnos_caja WHERE abierto = 1 ORDER BY id DESC LIMIT 1",
        [],
        |r| r.get(0),
    )
    .optional()
    .map_err(ErrorMostrador::from)
}

/// Calcula totales de un turno sin descontar dos veces devoluciones en efectivo.
pub fn calcular_totales_turno(
    conn: &Connection,
    turno_id: i64,
    fondo_inicial: i64,
    mostrar_esperado: bool,
) -> Result<(TotalesTurno, i64), ErrorMostrador> {
    let cantidad_ventas: i64 = conn.query_row(
        "SELECT COUNT(*) FROM ventas WHERE turno_id = ?1 AND anulada = 0",
        [turno_id],
        |r| r.get(0),
    )?;
    let cantidad_anuladas: i64 = conn.query_row(
        "SELECT COUNT(*) FROM ventas WHERE turno_id = ?1 AND anulada = 1",
        [turno_id],
        |r| r.get(0),
    )?;

    // Agrupa pagos de ventas activas por medio de pago
    let mut stmt_pagos = conn.prepare(
        "SELECT vp.medio_pago_codigo,
                COALESCE(mp.nombre, vp.medio_pago_codigo),
                COALESCE(mp.impacta_caja_fisica, 0),
                SUM(vp.monto_centavos),
                COUNT(vp.id)
         FROM venta_pagos vp
         JOIN ventas v ON v.id = vp.venta_id
         LEFT JOIN medios_pago mp ON LOWER(mp.codigo) = LOWER(vp.medio_pago_codigo)
         WHERE v.turno_id = ?1 AND v.anulada = 0
         GROUP BY vp.medio_pago_codigo
         ORDER BY COALESCE(mp.orden, 999) ASC",
    )?;
    let filas_pagos = stmt_pagos.query_map([turno_id], |r| {
        let impacta = r.get::<_, i64>(2)? != 0;
        let monto = r.get::<_, i64>(3)?;
        let cant = r.get::<_, i64>(4)?;
        Ok((
            TotalPorMedio {
                medio_codigo: r.get(0)?,
                medio_nombre: r.get(1)?,
                impacta_caja_fisica: impacta,
                monto_centavos: if !impacta || mostrar_esperado {
                    Some(monto)
                } else {
                    None
                },
                cantidad_pagos: Some(cant),
            },
            impacta,
            monto,
        ))
    })?;

    let mut por_medio = Vec::new();
    let mut ventas_efectivo = 0_i64;
    for f in filas_pagos {
        let (item, impacta, monto) = f?;
        if impacta {
            ventas_efectivo = ventas_efectivo.saturating_add(monto);
        }
        por_medio.push(item);
    }

    // Suma movimientos no anulados del turno (incluye devoluciones y anulaciones UNA sola vez)
    let mut stmt_mov = conn.prepare(
        "SELECT tipo, monto_centavos FROM movimientos_caja WHERE turno_id = ?1 AND anulado = 0",
    )?;
    let filas_mov = stmt_mov.query_map([turno_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;

    let mut ingresos = 0_i64;
    let mut cobros_fiado = 0_i64;
    let mut egresos = 0_i64;
    let mut devoluciones_efectivo = 0_i64;
    for f in filas_mov {
        let (tipo, monto) = f?;
        match tipo.as_str() {
            "ingreso" => ingresos = ingresos.saturating_add(monto),
            "cobro_fiado" => cobros_fiado = cobros_fiado.saturating_add(monto),
            "devolucion" => {
                egresos = egresos.saturating_add(monto);
                devoluciones_efectivo = devoluciones_efectivo.saturating_add(monto);
            }
            "egreso" | "retiro" | "anulacion" => egresos = egresos.saturating_add(monto),
            _ => {}
        }
    }

    let esperado = fondo_inicial
        .saturating_add(ventas_efectivo)
        .saturating_add(ingresos)
        .saturating_add(cobros_fiado)
        .saturating_sub(egresos);

    Ok((
        TotalesTurno {
            cantidad_ventas,
            cantidad_anuladas,
            por_medio,
            ventas_efectivo_centavos: if mostrar_esperado {
                Some(ventas_efectivo)
            } else {
                None
            },
            ingresos_centavos: if mostrar_esperado {
                Some(ingresos)
            } else {
                None
            },
            cobros_fiado_centavos: if mostrar_esperado {
                Some(cobros_fiado)
            } else {
                None
            },
            egresos_centavos: if mostrar_esperado {
                Some(egresos)
            } else {
                None
            },
            devoluciones_efectivo_centavos: if mostrar_esperado {
                Some(devoluciones_efectivo)
            } else {
                None
            },
            esperado_visible_centavos: if mostrar_esperado {
                Some(esperado)
            } else {
                None
            },
        },
        esperado,
    ))
}

fn listar_movimientos_turno(
    conn: &Connection,
    turno_id: i64,
    mostrar_esperado: bool,
) -> Result<Vec<MovimientoCaja>, ErrorMostrador> {
    let mut stmt = conn.prepare(
        "SELECT id, turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado
         FROM movimientos_caja
         WHERE turno_id = ?1
         ORDER BY id DESC",
    )?;
    let filas = stmt.query_map([turno_id], |r| {
        let monto: i64 = r.get(5)?;
        Ok(MovimientoCaja {
            id: r.get(0)?,
            turno_id: r.get(1)?,
            fecha: r.get(2)?,
            tipo: r.get(3)?,
            concepto: r.get(4)?,
            monto_centavos: if mostrar_esperado { Some(monto) } else { None },
            referencia_tipo: r.get(6)?,
            referencia_id: r.get(7)?,
            anulado: r.get::<_, i64>(8)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

type FilaTurnoCaja = (
    i64,
    String,
    String,
    Option<String>,
    i64,
    i64,
    i64,
    i64,
    String,
    Option<String>,
    String,
    String,
    i64,
);

fn armar_turno(
    conn: &Connection,
    actor: &ContextoSesion,
    id: i64,
) -> Result<TurnoCaja, ErrorMostrador> {
    let fila: FilaTurnoCaja = conn.query_row(
        "SELECT t.caja_id, COALESCE(u.nombre, ''), t.abierto_en, t.cerrado_en, t.fondo_inicial_centavos,
                t.esperado_centavos, t.contado_centavos, t.diferencia_centavos,
                t.arqueo_denominaciones_json, t.snapshot_json, t.nota_apertura, t.nota_cierre, t.abierto
         FROM turnos_caja t
         LEFT JOIN usuarios u ON u.id = t.usuario_id
         WHERE t.id = ?1",
        [id],
        |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
                r.get(9)?,
                r.get(10)?,
                r.get(11)?,
                r.get(12)?,
            ))
        },
    )?;

    let (
        caja_id,
        usuario_nombre,
        abierto_en,
        cerrado_en,
        fondo_inicial,
        esperado_db,
        contado,
        diferencia_db,
        arqueo_json,
        snapshot_json,
        nota_apertura,
        nota_cierre,
        abierto_int,
    ) = fila;
    let abierto = abierto_int != 0;
    let ciego = abierto && es_arqueo_ciego(conn);
    let mostrar_esperado =
        !ciego || !actor.seguridad_activa || actor.tiene_permiso("cash.view_expected");

    let totales = if !abierto {
        if let Some(raw) = snapshot_json {
            match serde_json::from_str::<TotalesTurno>(&raw) {
                Ok(t) => t,
                Err(err) => {
                    eprintln!("Advertencia al leer snapshot del turno #{id}: {err}");
                    calcular_totales_turno(conn, id, fondo_inicial, true)?.0
                }
            }
        } else {
            calcular_totales_turno(conn, id, fondo_inicial, true)?.0
        }
    } else {
        calcular_totales_turno(conn, id, fondo_inicial, mostrar_esperado)?.0
    };

    let es_turno_dia_anterior = abierto
        && parsear_fecha_prefijo(&abierto_en).is_some_and(|fecha_ap| fecha_ap < hoy_ar_naive());
    let movimientos = listar_movimientos_turno(conn, id, mostrar_esperado)?;
    Ok(TurnoCaja {
        id,
        caja_id,
        usuario_nombre,
        abierto_en,
        cerrado_en,
        fondo_inicial_centavos: fondo_inicial,
        esperado_centavos: if abierto {
            totales.esperado_visible_centavos
        } else {
            Some(esperado_db)
        },
        contado_centavos: contado,
        diferencia_centavos: if abierto { None } else { Some(diferencia_db) },
        arqueo_denominaciones_json: arqueo_json,
        nota_apertura,
        nota_cierre,
        abierto,
        es_turno_dia_anterior,
        totales,
        movimientos,
    })
}

/// Obtiene el turno de caja abierto actualmente, si existe.
pub fn obtener_turno_activo(
    conn: &Connection,
    actor: &ContextoSesion,
) -> Result<Option<TurnoCaja>, ErrorMostrador> {
    let Some(tid) = obtener_turno_activo_id(conn)? else {
        return Ok(None);
    };
    Ok(Some(armar_turno(conn, actor, tid)?))
}

/// Abre un nuevo turno de caja verificando que no exista otro abierto (atómico en transacción).
pub fn abrir_turno(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaAbrirTurno,
) -> Result<TurnoCaja, ErrorMostrador> {
    let tx = conn.transaction()?;
    if obtener_turno_activo_id(&tx)?.is_some() {
        return Err(ErrorMostrador::Validacion(
            "Ya existe un turno de caja abierto.".to_string(),
        ));
    }
    if entrada.fondo_inicial_centavos < 0 {
        return Err(ErrorMostrador::Validacion(
            "El fondo inicial no puede ser negativo.".to_string(),
        ));
    }
    let caja_id: i64 = tx.query_row("SELECT id FROM cajas ORDER BY id ASC LIMIT 1", [], |r| {
        r.get(0)
    })?;
    let ahora = ahora_local_iso();
    tx.execute(
        "INSERT INTO turnos_caja
            (caja_id, usuario_id, abierto_en, fondo_inicial_centavos, nota_apertura, abierto)
         VALUES (?1, ?2, ?3, ?4, ?5, 1)",
        params![
            caja_id,
            actor.usuario_id,
            ahora,
            entrada.fondo_inicial_centavos,
            entrada.nota.trim()
        ],
    )?;
    let tid = tx.last_insert_rowid();
    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "caja_abrir",
        "turno_caja",
        Some(tid),
        &format!(
            "Turno #{tid} abierto con fondo {}",
            entrada.fondo_inicial_centavos
        ),
    )?;
    tx.commit()?;
    armar_turno(conn, actor, tid)
}

/// Registra un movimiento manual (`ingreso`, `egreso` o `retiro`) en el turno activo (atómico).
pub fn registrar_movimiento_caja(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaMovimientoCaja,
) -> Result<TurnoCaja, ErrorMostrador> {
    let tx = conn.transaction()?;
    let tid = obtener_turno_activo_id(&tx)?.ok_or_else(|| {
        ErrorMostrador::Validacion(
            "Abrí un turno de caja antes de registrar movimientos.".to_string(),
        )
    })?;
    let tipo = match entrada.tipo.trim() {
        t @ ("ingreso" | "egreso" | "retiro") => t,
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Tipo de movimiento inválido (use ingreso, egreso o retiro).".to_string(),
            ))
        }
    };
    let concepto = validar_texto_obligatorio(&entrada.concepto, "Concepto", 100)?;
    if entrada.monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El monto debe ser mayor a cero.".to_string(),
        ));
    }

    tx.execute(
        "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, anulado)
         VALUES (?1, ?2, ?3, ?4, ?5, 'manual', 0)",
        params![tid, ahora_local_iso(), tipo, concepto, entrada.monto_centavos],
    )?;
    let mid = tx.last_insert_rowid();
    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "caja_movimiento",
        "movimiento_caja",
        Some(mid),
        &format!(
            "Movimiento {tipo} '{concepto}': {} centavos",
            entrada.monto_centavos
        ),
    )?;
    tx.commit()?;
    armar_turno(conn, actor, tid)
}

/// Anula un movimiento manual de un turno todavía abierto (atómico en transacción).
pub fn anular_movimiento_caja(
    conn: &mut Connection,
    actor: &ContextoSesion,
    movimiento_id: i64,
) -> Result<TurnoCaja, ErrorMostrador> {
    let tx = conn.transaction()?;
    let fila: Option<(i64, String, String, i64, i64, i64)> = tx
        .query_row(
            "SELECT m.turno_id, m.tipo, m.concepto, m.monto_centavos, m.anulado, t.abierto
             FROM movimientos_caja m
             JOIN turnos_caja t ON t.id = m.turno_id
             WHERE m.id = ?1",
            [movimiento_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    let Some((tid, tipo, concepto, monto, ya_anulado, turno_abierto)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Movimiento #{movimiento_id}"
        )));
    };
    if turno_abierto == 0 {
        return Err(ErrorMostrador::Validacion(
            "No se puede anular un movimiento de un turno cerrado.".to_string(),
        ));
    }
    if ya_anulado != 0 {
        return Err(ErrorMostrador::Validacion(
            "El movimiento ya estaba anulado.".to_string(),
        ));
    }
    if !matches!(tipo.as_str(), "ingreso" | "egreso" | "retiro") {
        return Err(ErrorMostrador::Validacion(
            "Solo se pueden anular movimientos manuales.".to_string(),
        ));
    }
    tx.execute(
        "UPDATE movimientos_caja SET anulado = 1 WHERE id = ?1",
        [movimiento_id],
    )?;
    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "caja_movimiento_anular",
        "movimiento_caja",
        Some(movimiento_id),
        &format!("Anulado movimiento {tipo} '{concepto}' ({monto} centavos)"),
    )?;
    tx.commit()?;
    armar_turno(conn, actor, tid)
}

/// Cierra el turno activo, calcula el contado desde billetes (si se enviaron) y congela el Reporte Z.
pub fn cerrar_turno(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaCerrarTurno,
) -> Result<TurnoCaja, ErrorMostrador> {
    let tx = conn.transaction()?;
    let tid = obtener_turno_activo_id(&tx)?.ok_or_else(|| {
        ErrorMostrador::Validacion("No hay ningún turno abierto para cerrar.".to_string())
    })?;
    let fondo_inicial: i64 = tx.query_row(
        "SELECT fondo_inicial_centavos FROM turnos_caja WHERE id = ?1",
        [tid],
        |r| r.get(0),
    )?;

    let (contado, arqueo_json) = if !entrada.denominaciones.is_empty() {
        let mut total = 0_i64;
        let mut mapa: HashMap<String, i64> = HashMap::new();
        for d in &entrada.denominaciones {
            if d.valor_centavos <= 0 || d.cantidad < 0 {
                return Err(ErrorMostrador::Validacion(
                    "Conteo de billetes inválido.".to_string(),
                ));
            }
            let valida: i64 = tx.query_row(
                "SELECT COUNT(*) FROM denominaciones_efectivo WHERE valor_centavos = ?1 AND activa = 1",
                [d.valor_centavos],
                |r| r.get(0),
            )?;
            if valida == 0 {
                return Err(ErrorMostrador::Validacion(format!(
                    "Denominación no válida o inactiva: {} centavos.",
                    d.valor_centavos
                )));
            }
            let parcial = d.valor_centavos.checked_mul(d.cantidad).ok_or_else(|| {
                ErrorMostrador::Validacion("Overflow en conteo de billetes.".to_string())
            })?;
            total = total.checked_add(parcial).ok_or_else(|| {
                ErrorMostrador::Validacion("Overflow en total de arqueo.".to_string())
            })?;
            if d.cantidad > 0 {
                let entry = mapa.entry(d.valor_centavos.to_string()).or_insert(0);
                *entry = entry.checked_add(d.cantidad).ok_or_else(|| {
                    ErrorMostrador::Validacion("Overflow acumulando denominación.".to_string())
                })?;
            }
        }
        (total, serde_json::to_string(&mapa)?)
    } else {
        let c = entrada.contado_centavos.ok_or_else(|| {
            ErrorMostrador::Validacion(
                "Ingresá el efectivo contado o el detalle de billetes.".to_string(),
            )
        })?;
        if c < 0 {
            return Err(ErrorMostrador::Validacion(
                "El efectivo contado no puede ser negativo.".to_string(),
            ));
        }
        (c, "{}".to_string())
    };

    let (totales, esperado) = calcular_totales_turno(&tx, tid, fondo_inicial, true)?;
    let diferencia = contado.saturating_sub(esperado);
    let snapshot_json = serde_json::to_string(&totales)?;

    tx.execute(
        "UPDATE turnos_caja SET
            cerrado_en = ?1,
            esperado_centavos = ?2,
            contado_centavos = ?3,
            diferencia_centavos = ?4,
            arqueo_denominaciones_json = ?5,
            snapshot_json = ?6,
            nota_cierre = ?7,
            abierto = 0
         WHERE id = ?8",
        params![
            ahora_local_iso(),
            esperado,
            contado,
            diferencia,
            arqueo_json,
            snapshot_json,
            entrada.nota_cierre.trim(),
            tid
        ],
    )?;

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "caja_cerrar",
        "turno_caja",
        Some(tid),
        &format!("Turno #{tid} cerrado. Esperado={esperado}, Contado={contado}, Dif={diferencia}"),
    )?;
    tx.commit()?;
    armar_turno(conn, actor, tid)
}

/// Lista los últimos turnos de caja ordenados del más reciente al más antiguo.
pub fn listar_turnos(
    conn: &Connection,
    actor: &ContextoSesion,
    limite: Option<i64>,
) -> Result<Vec<TurnoCaja>, ErrorMostrador> {
    let lim = limite.unwrap_or(20).clamp(1, 100);
    let mut stmt = conn.prepare("SELECT id FROM turnos_caja ORDER BY id DESC LIMIT ?1")?;
    let ids = stmt.query_map([lim], |r| r.get::<_, i64>(0))?;
    let mut out = Vec::new();
    for id in ids {
        out.push(armar_turno(conn, actor, id?)?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;

    #[test]
    fn es_arqueo_ciego_fail_closed_y_suma_denominaciones_duplicadas() -> Result<(), ErrorMostrador>
    {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            // Valor explícito "0" → no ciego.
            conn.execute(
                "UPDATE configuracion SET valor = '0' WHERE clave = 'arqueo_ciego'",
                [],
            )?;
            assert!(!es_arqueo_ciego(conn));
            // Valor corrupto → ciego (fail-closed).
            conn.execute(
                "UPDATE configuracion SET valor = 'quizas' WHERE clave = 'arqueo_ciego'",
                [],
            )?;
            assert!(es_arqueo_ciego(conn));
            // Clave ausente → ciego (fail-closed).
            conn.execute("DELETE FROM configuracion WHERE clave = 'arqueo_ciego'", [])?;
            assert!(es_arqueo_ciego(conn));

            // Denominaciones duplicadas deben sumarse en total y en arqueo_denominaciones_json.
            let actor = seguridad::resolver_sesion(conn, None)?;
            let _ = abrir_turno(
                conn,
                &actor,
                &EntradaAbrirTurno {
                    fondo_inicial_centavos: 0,
                    nota: String::new(),
                },
            )?;
            let denom: i64 = conn.query_row(
                "SELECT valor_centavos FROM denominaciones_efectivo WHERE activa = 1 LIMIT 1",
                [],
                |r| r.get(0),
            )?;
            let cerrado = cerrar_turno(
                conn,
                &actor,
                &EntradaCerrarTurno {
                    contado_centavos: None,
                    denominaciones: vec![
                        ConteoDenominacion {
                            valor_centavos: denom,
                            cantidad: 2,
                        },
                        ConteoDenominacion {
                            valor_centavos: denom,
                            cantidad: 3,
                        },
                    ],
                    nota_cierre: String::new(),
                },
            )?;
            assert_eq!(cerrado.contado_centavos, denom * 5);
            let mapa: HashMap<String, i64> =
                serde_json::from_str(&cerrado.arqueo_denominaciones_json)?;
            assert_eq!(mapa.get(&denom.to_string()).copied(), Some(5));
            Ok(())
        })
    }
}
