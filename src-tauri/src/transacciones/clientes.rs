//! Gestión de clientes y cuenta corriente bidireccional (deuda y saldo a favor / señas).
//!
//! Convención de signos en `clientes.saldo_centavos`:
//! - `> 0`: el cliente debe dinero al comercio.
//! - `= 0`: cuenta saldada.
//! - `< 0`: el cliente posee saldo a favor / seña.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::core::validacion::{
    validar_cuit_argentino, validar_email, validar_telefono, validar_texto_obligatorio,
};
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};
use crate::transacciones::{caja, medios_pago};

/// Ficha resumida de un cliente.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClienteResumen {
    /// Identificador único.
    pub id: i64,
    /// Nombre o razón social.
    pub nombre: String,
    /// CUIT o DNI.
    pub documento: String,
    /// Condición frente al IVA.
    pub condicion_iva: String,
    /// Teléfono de contacto.
    pub telefono: String,
    /// Correo electrónico.
    pub email: String,
    /// Dirección comercial o particular.
    pub direccion: String,
    /// Nota interna.
    pub nota: String,
    /// Saldo actual (`> 0` deuda, `< 0` a favor / seña).
    pub saldo_centavos: i64,
    /// Límite de crédito (`0` = sin tope).
    pub limite_centavos: i64,
    /// Estado lógico.
    pub activo: bool,
    /// `true` si los datos personales fueron anonimizados según Ley 25.326.
    pub anonimizado: bool,
}

/// Resumen mínimo de venta incluido en la exportación Ley 25.326 de un cliente.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VentaClienteResumen {
    /// ID de venta.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// Total en centavos.
    pub total_centavos: i64,
    /// `true` si la venta fue anulada.
    pub anulada: bool,
}

/// Paquete portátil de datos personales de un cliente (Ley 25.326).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportacionCliente {
    /// Ficha actual del cliente.
    pub cliente: ClienteResumen,
    /// Movimientos de cuenta corriente.
    pub movimientos: Vec<MovimientoCliente>,
    /// Resumen de ventas asociadas.
    pub ventas_resumen: Vec<VentaClienteResumen>,
    /// Fecha/hora ISO 8601 `-03:00` de exportación.
    pub exportado_en: String,
}

/// Datos para crear o actualizar un cliente.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaCliente {
    /// `None` para alta, `Some(id)` para edición.
    pub id: Option<i64>,
    /// Nombre o razón social.
    pub nombre: String,
    /// CUIT (se valida Módulo 11 si tiene 11 dígitos) o DNI.
    #[serde(default)]
    pub documento: String,
    /// Condición IVA (`consumidor_final`, `responsable_inscripto`, `monotributo`, `exento`).
    #[serde(default)]
    pub condicion_iva: String,
    /// Teléfono opcional.
    #[serde(default)]
    pub telefono: String,
    /// Email opcional.
    #[serde(default)]
    pub email: String,
    /// Dirección opcional.
    #[serde(default)]
    pub direccion: String,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
    /// Límite de crédito en centavos (`>= 0`).
    #[serde(default)]
    pub limite_centavos: i64,
}

/// Fila del libro de cuenta corriente con saldo corrido conciliado.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovimientoCliente {
    /// Identificador único.
    pub id: i64,
    /// Fecha/hora local.
    pub fecha: String,
    /// Tipo (`venta_fiado`, `cobro`, `sena`, `devolucion`, `anulacion_venta`, `anulacion_cobro`, `saldo_inicial_legacy`).
    pub tipo: String,
    /// ID de referencia exacto.
    pub referencia_id: Option<i64>,
    /// Variación aplicada (`+` suma deuda, `-` reduce deuda o suma saldo a favor).
    pub monto_centavos: i64,
    /// Medio de pago usado (si aplica).
    pub medio_pago_codigo: String,
    /// Descripción del movimiento.
    pub nota: String,
    /// Saldo acumulado luego de este movimiento.
    pub saldo_corrido_centavos: i64,
    /// `true` si el pago ya fue anulado mediante contra-asiento.
    pub anulado: bool,
}

/// Libro completo de cuenta corriente de un cliente.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibroCliente {
    /// Ficha del cliente.
    pub cliente: ClienteResumen,
    /// Movimientos ordenados cronológicamente con saldo corrido.
    pub movimientos: Vec<MovimientoCliente>,
}

/// Entrada para registrar un cobro o seña a cuenta de un cliente.
#[derive(Debug, Clone, Deserialize)]
pub struct EntradaPagoCliente {
    /// ID del cliente.
    pub cliente_id: i64,
    /// Importe en centavos (`> 0`).
    pub monto_centavos: i64,
    /// Código del medio de pago.
    pub medio_pago_codigo: String,
    /// `cobro` o `sena`.
    #[serde(default = "tipo_cobro_defecto")]
    pub tipo: String,
    /// Nota opcional.
    #[serde(default)]
    pub nota: String,
}

fn tipo_cobro_defecto() -> String {
    "cobro".to_string()
}

/// Lista clientes activos con filtro de texto y opción de solo deudores.
pub fn listar_clientes(
    conn: &Connection,
    busqueda: Option<&str>,
    solo_con_deuda: bool,
) -> Result<Vec<ClienteResumen>, ErrorMostrador> {
    let patron = busqueda
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let mut stmt = conn.prepare(
        "SELECT id, nombre, documento, condicion_iva, telefono, email, direccion, nota,
                saldo_centavos, limite_centavos, activo, anonimizado
         FROM clientes
         WHERE activo = 1
           AND (?1 = 0 OR saldo_centavos > 0)
           AND (?2 IS NULL OR LOWER(nombre) LIKE LOWER(?2) OR LOWER(documento) LIKE LOWER(?2) OR LOWER(telefono) LIKE LOWER(?2))
         ORDER BY nombre ASC",
    )?;
    let filas = stmt.query_map(params![i64::from(solo_con_deuda), patron], |r| {
        Ok(ClienteResumen {
            id: r.get(0)?,
            nombre: r.get(1)?,
            documento: r.get(2)?,
            condicion_iva: r.get(3)?,
            telefono: r.get(4)?,
            email: r.get(5)?,
            direccion: r.get(6)?,
            nota: r.get(7)?,
            saldo_centavos: r.get(8)?,
            limite_centavos: r.get(9)?,
            activo: r.get::<_, i64>(10)? != 0,
            anonimizado: r.get::<_, i64>(11)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for f in filas {
        out.push(f?);
    }
    Ok(out)
}

/// Obtiene un cliente por ID.
pub fn obtener_cliente(conn: &Connection, id: i64) -> Result<ClienteResumen, ErrorMostrador> {
    conn.query_row(
        "SELECT id, nombre, documento, condicion_iva, telefono, email, direccion, nota,
                saldo_centavos, limite_centavos, activo, anonimizado
         FROM clientes WHERE id = ?1",
        [id],
        |r| {
            Ok(ClienteResumen {
                id: r.get(0)?,
                nombre: r.get(1)?,
                documento: r.get(2)?,
                condicion_iva: r.get(3)?,
                telefono: r.get(4)?,
                email: r.get(5)?,
                direccion: r.get(6)?,
                nota: r.get(7)?,
                saldo_centavos: r.get(8)?,
                limite_centavos: r.get(9)?,
                activo: r.get::<_, i64>(10)? != 0,
                anonimizado: r.get::<_, i64>(11)? != 0,
            })
        },
    )
    .optional()?
    .ok_or_else(|| ErrorMostrador::NoEncontrado(format!("Cliente #{id}")))
}

/// Crea o actualiza un cliente de forma atómica validando CUIT (Módulo 11 si tiene 11 dígitos), teléfono y email.
pub fn guardar_cliente(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaCliente,
) -> Result<ClienteResumen, ErrorMostrador> {
    let nombre = validar_texto_obligatorio(&entrada.nombre, "Nombre del cliente", 100)?;
    let telefono = validar_telefono(&entrada.telefono)?;
    let email = validar_email(&entrada.email)?;
    let doc_raw = entrada.documento.trim();
    let solo_digitos: String = doc_raw.chars().filter(char::is_ascii_digit).collect();
    let documento = if doc_raw.is_empty() {
        String::new()
    } else if solo_digitos.len() == 11 {
        validar_cuit_argentino(doc_raw)?
    } else {
        doc_raw.to_string()
    };
    let condicion_iva = match entrada.condicion_iva.trim() {
        c @ ("consumidor_final" | "responsable_inscripto" | "monotributo" | "exento") => c,
        _ => "consumidor_final",
    };
    if entrada.limite_centavos < 0 {
        return Err(ErrorMostrador::Validacion(
            "El límite de crédito no puede ser negativo.".to_string(),
        ));
    }

    let tx = conn.transaction()?;
    let cid = if let Some(id) = entrada.id {
        let previo = obtener_cliente(&tx, id)?;
        if previo.limite_centavos != entrada.limite_centavos
            && actor.seguridad_activa
            && !actor.tiene_permiso("customers.credit_limit")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para modificar límites de crédito.".to_string(),
            ));
        }
        tx.execute(
            "UPDATE clientes SET nombre = ?1, documento = ?2, condicion_iva = ?3, telefono = ?4,
                    email = ?5, direccion = ?6, nota = ?7, limite_centavos = ?8
             WHERE id = ?9",
            params![
                nombre,
                documento,
                condicion_iva,
                telefono,
                email,
                entrada.direccion.trim(),
                entrada.nota.trim(),
                entrada.limite_centavos,
                id
            ],
        )?;
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "cliente_editar",
            "cliente",
            Some(id),
            &format!("Cliente '{nombre}' actualizado"),
        )?;
        id
    } else {
        if entrada.limite_centavos > 0
            && actor.seguridad_activa
            && !actor.tiene_permiso("customers.credit_limit")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para asignar límites de crédito.".to_string(),
            ));
        }
        tx.execute(
            "INSERT INTO clientes
                (nombre, documento, condicion_iva, telefono, email, direccion, nota, saldo_centavos, limite_centavos, activo)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, 1)",
            params![
                nombre,
                documento,
                condicion_iva,
                telefono,
                email,
                entrada.direccion.trim(),
                entrada.nota.trim(),
                entrada.limite_centavos
            ],
        )?;
        let nuevo_id = tx.last_insert_rowid();
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "cliente_crear",
            "cliente",
            Some(nuevo_id),
            &format!("Cliente '{nombre}' creado"),
        )?;
        nuevo_id
    };

    let guardado = obtener_cliente(&tx, cid)?;
    tx.commit()?;
    Ok(guardado)
}

/// Devuelve el libro de movimientos del cliente con saldo corrido conciliado.
pub fn obtener_libro_cliente(
    conn: &Connection,
    cliente_id: i64,
) -> Result<LibroCliente, ErrorMostrador> {
    let cliente = obtener_cliente(conn, cliente_id)?;
    let mut stmt = conn.prepare(
        "SELECT cm.id, cm.fecha, cm.tipo, cm.referencia_id, cm.monto_centavos,
                cm.medio_pago_codigo, cm.nota,
                EXISTS(SELECT 1 FROM cliente_movimientos a
                       WHERE a.tipo = 'anulacion_cobro' AND a.referencia_id = cm.id)
         FROM cliente_movimientos cm
         WHERE cm.cliente_id = ?1
         ORDER BY cm.id ASC",
    )?;
    let filas = stmt.query_map([cliente_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<i64>>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, i64>(7)? != 0,
        ))
    })?;

    let mut saldo_corrido = 0_i64;
    let mut movimientos = Vec::new();
    for f in filas {
        let (id, fecha, tipo, referencia_id, monto, medio, nota, anulado) = f?;
        saldo_corrido = saldo_corrido.saturating_add(monto);
        movimientos.push(MovimientoCliente {
            id,
            fecha,
            tipo,
            referencia_id,
            monto_centavos: monto,
            medio_pago_codigo: medio,
            nota,
            saldo_corrido_centavos: saldo_corrido,
            anulado,
        });
    }

    Ok(LibroCliente {
        cliente,
        movimientos,
    })
}

/// Registra un cobro o seña en cuenta corriente y refleja el ingreso en caja si el medio es efectivo.
pub fn registrar_pago_cliente(
    conn: &mut Connection,
    actor: &ContextoSesion,
    entrada: &EntradaPagoCliente,
) -> Result<LibroCliente, ErrorMostrador> {
    if entrada.monto_centavos <= 0 {
        return Err(ErrorMostrador::Validacion(
            "El importe del cobro debe ser mayor a cero.".to_string(),
        ));
    }
    let tipo = match entrada.tipo.trim() {
        "sena" => "sena",
        _ => "cobro",
    };

    let tx = conn.transaction()?;
    let cli = obtener_cliente(&tx, entrada.cliente_id)?;
    let medio = medios_pago::obtener_medio_por_codigo(&tx, &entrada.medio_pago_codigo)?
        .filter(|m| m.activo && !m.requiere_cliente)
        .ok_or_else(|| {
            ErrorMostrador::Validacion("Medio de cobro inválido o no habilitado.".to_string())
        })?;

    let ahora = ahora_local_iso();
    let delta = -entrada.monto_centavos;
    tx.execute(
        "UPDATE clientes SET saldo_centavos = saldo_centavos + ?1 WHERE id = ?2",
        params![delta, cli.id],
    )?;
    tx.execute(
        "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, monto_centavos, medio_pago_codigo, nota)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            cli.id,
            ahora,
            tipo,
            delta,
            medio.codigo,
            if entrada.nota.trim().is_empty() {
                if tipo == "sena" { "Seña / saldo a favor" } else { "Cobro en mostrador" }
            } else {
                entrada.nota.trim()
            }
        ],
    )?;
    let mov_id = tx.last_insert_rowid();

    if medio.impacta_caja_fisica {
        // BED-011: exigir turno abierto si el cobro ingresa efectivo físico al cajón.
        let tid = caja::obtener_turno_activo_id(&tx)?.ok_or_else(|| {
            ErrorMostrador::Validacion(
                "Abrí un turno de caja antes de registrar un cobro en efectivo.".to_string(),
            )
        })?;
        tx.execute(
            "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado)
             VALUES (?1, ?2, 'cobro_fiado', ?3, ?4, 'cliente_movimiento', ?5, 0)",
            params![
                tid,
                ahora,
                format!("Cobro cta. cte.: {}", cli.nombre),
                entrada.monto_centavos,
                mov_id
            ],
        )?;
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "cliente_cobro",
        "cliente_movimiento",
        Some(mov_id),
        &format!(
            "{} de {} para '{}'",
            tipo, entrada.monto_centavos, cli.nombre
        ),
    )?;
    tx.commit()?;
    obtener_libro_cliente(conn, entrada.cliente_id)
}

/// Anula un cobro o seña por ID exacto mediante contra-asiento (corrige `FIN-08`).
pub fn anular_pago_cliente(
    conn: &mut Connection,
    actor: &ContextoSesion,
    movimiento_id: i64,
) -> Result<LibroCliente, ErrorMostrador> {
    let tx = conn.transaction()?;
    let fila: Option<(i64, String, i64)> = tx
        .query_row(
            "SELECT cliente_id, tipo, monto_centavos FROM cliente_movimientos WHERE id = ?1",
            [movimiento_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((cliente_id, tipo, monto_orig)) = fila else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Movimiento de cliente #{movimiento_id}"
        )));
    };
    if !matches!(tipo.as_str(), "cobro" | "sena") {
        return Err(ErrorMostrador::Validacion(
            "Solo se pueden anular cobros o señas.".to_string(),
        ));
    }
    let ya_anulado: i64 = tx.query_row(
        "SELECT COUNT(*) FROM cliente_movimientos WHERE tipo = 'anulacion_cobro' AND referencia_id = ?1",
        [movimiento_id],
        |r| r.get(0),
    )?;
    if ya_anulado > 0 {
        return Err(ErrorMostrador::Validacion(
            "Este cobro ya fue anulado previamente.".to_string(),
        ));
    }

    let reversion = -monto_orig; // positivo: vuelve a sumar deuda
    let ahora = ahora_local_iso();
    tx.execute(
        "UPDATE clientes SET saldo_centavos = saldo_centavos + ?1 WHERE id = ?2",
        params![reversion, cliente_id],
    )?;
    tx.execute(
        "INSERT INTO cliente_movimientos (cliente_id, fecha, tipo, referencia_id, monto_centavos, nota)
         VALUES (?1, ?2, 'anulacion_cobro', ?3, ?4, ?5)",
        params![
            cliente_id,
            ahora,
            movimiento_id,
            reversion,
            format!("Anulación de cobro #{movimiento_id}")
        ],
    )?;

    // Vinculación exacta con el movimiento de caja por ID (sin colisiones por minuto)
    let mov_caja: Option<(i64, i64, i64)> = tx
        .query_row(
            "SELECT m.id, m.turno_id, t.abierto
             FROM movimientos_caja m
             JOIN turnos_caja t ON t.id = m.turno_id
             WHERE m.referencia_tipo = 'cliente_movimiento' AND m.referencia_id = ?1 AND m.anulado = 0
             LIMIT 1",
            [movimiento_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;

    if let Some((mc_id, _mc_turno, abierto)) = mov_caja {
        if abierto != 0 {
            tx.execute(
                "UPDATE movimientos_caja SET anulado = 1 WHERE id = ?1",
                [mc_id],
            )?;
        } else {
            // BED-011: no omitir silenciosamente la reversión en caja física si el turno cerró.
            let turno_actual = caja::obtener_turno_activo_id(&tx)?.ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "Abrí un turno de caja antes de anular un cobro en efectivo de un turno cerrado."
                        .to_string(),
                )
            })?;
            tx.execute(
                "INSERT INTO movimientos_caja (turno_id, fecha, tipo, concepto, monto_centavos, referencia_tipo, referencia_id, anulado)
                 VALUES (?1, ?2, 'anulacion', ?3, ?4, 'anulacion_cobro', ?5, 0)",
                params![
                    turno_actual,
                    ahora,
                    format!("Reversión cobro cliente #{movimiento_id}"),
                    reversion,
                    movimiento_id
                ],
            )?;
        }
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "cliente_cobro_anular",
        "cliente_movimiento",
        Some(movimiento_id),
        &format!("Cobro #{movimiento_id} anulado ({reversion} centavos)"),
    )?;
    tx.commit()?;
    obtener_libro_cliente(conn, cliente_id)
}

/// Exporta los datos personales y el historial asociado de un cliente (Ley 25.326).
pub fn exportar_datos_cliente(
    conn: &Connection,
    actor: &ContextoSesion,
    cliente_id: i64,
) -> Result<ExportacionCliente, ErrorMostrador> {
    let libro = obtener_libro_cliente(conn, cliente_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, fecha, total_centavos, anulada
         FROM ventas
         WHERE cliente_id = ?1
         ORDER BY id DESC",
    )?;
    let ventas_resumen = stmt
        .query_map([cliente_id], |r| {
            Ok(VentaClienteResumen {
                id: r.get(0)?,
                fecha: r.get(1)?,
                total_centavos: r.get(2)?,
                anulada: r.get::<_, i64>(3)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "cliente_exportar_datos",
        "cliente",
        Some(cliente_id),
        &format!("Exportación de datos personales Ley 25.326 para cliente #{cliente_id}"),
    )?;
    Ok(ExportacionCliente {
        cliente: libro.cliente,
        movimientos: libro.movimientos,
        ventas_resumen,
        exportado_en: crate::core::fecha::ahora_ar_iso8601(),
    })
}

/// Anonimiza los datos personales de un cliente preservando integridad contable (Ley 25.326).
pub fn anonimizar_cliente(
    conn: &mut Connection,
    actor: &ContextoSesion,
    cliente_id: i64,
    motivo: &str,
) -> Result<ClienteResumen, ErrorMostrador> {
    let motivo_l = validar_texto_obligatorio(motivo, "Motivo de anonimización", 140)?;
    let tx = conn.transaction()?;
    let cli = obtener_cliente(&tx, cliente_id)?;
    if cli.anonimizado {
        return Err(ErrorMostrador::Validacion(
            "Este cliente ya fue anonimizado previamente.".to_string(),
        ));
    }
    let alias = format!("Cliente anonimizado #{cliente_id}");
    let reemplazo_pii = "[DATO SUPRIMIDO Ley 25.326]";
    let doc_limpio = cli.documento.trim();
    let doc_match_valido = doc_limpio.len() >= 3 && doc_limpio != "0";
    let pii_original: Vec<String> = [
        cli.nombre.trim().to_string(),
        if doc_match_valido {
            doc_limpio.to_string()
        } else {
            String::new()
        },
        cli.email.trim().to_string(),
        cli.telefono.trim().to_string(),
        cli.direccion.trim().to_string(),
    ]
    .into_iter()
    .filter(|v| v.len() >= 3)
    .collect();
    // Reemplazo seguro respetando límites de palabra para no corromper términos ajenos
    // (ej. nombre "Ana" no debe mutar "ganancia" ni "anulada").
    let reemplazar_con_limite = |texto: &str, aguja: &str| -> String {
        if aguja.is_empty() {
            return texto.to_string();
        }
        let texto_low = texto.to_lowercase();
        let aguja_low = aguja.to_lowercase();
        let chars_t: Vec<char> = texto.chars().collect();
        let chars_tl: Vec<char> = texto_low.chars().collect();
        let chars_al: Vec<char> = aguja_low.chars().collect();
        let len_a = chars_al.len();
        if len_a == 0 || chars_tl.len() < len_a {
            return texto.to_string();
        }
        let mut out = String::with_capacity(texto.len());
        let mut i = 0;
        while i < chars_tl.len() {
            if i + len_a <= chars_tl.len() && chars_tl[i..i + len_a] == chars_al[..] {
                let antes_ok = i == 0 || !chars_t[i - 1].is_alphanumeric();
                let despues_ok =
                    i + len_a == chars_t.len() || !chars_t[i + len_a].is_alphanumeric();
                if antes_ok && despues_ok {
                    out.push_str(reemplazo_pii);
                    i += len_a;
                    continue;
                }
            }
            out.push(chars_t[i]);
            i += 1;
        }
        out
    };
    let sanitizar = |texto: &str| -> String {
        let mut out = texto.to_string();
        for valor in &pii_original {
            out = reemplazar_con_limite(&out, valor);
        }
        out
    };
    fn sanitizar_valor_json(valor: &mut serde_json::Value, sanitizar_fn: &dyn Fn(&str) -> String) {
        match valor {
            serde_json::Value::String(s) => {
                let nuevo = sanitizar_fn(s);
                if nuevo != *s {
                    *s = nuevo;
                }
            }
            serde_json::Value::Array(arr) => {
                for item in arr {
                    sanitizar_valor_json(item, sanitizar_fn);
                }
            }
            serde_json::Value::Object(map) => {
                for (_, v) in map.iter_mut() {
                    sanitizar_valor_json(v, sanitizar_fn);
                }
            }
            _ => {}
        }
    }
    // Preservar respaldo legal ARCA: si el cliente tiene comprobantes con CAE emitido o en vuelo,
    // conservar nombre, documento, condición IVA y domicilio fiscal en `clientes` y en esas ventas.
    let tiene_facturas_cae: i64 = tx.query_row(
        "SELECT COUNT(*)
         FROM ventas v
         JOIN cola_arca ca ON ca.venta_id = v.id
         WHERE v.cliente_id = ?1
           AND ((ca.estado = 'emitido' AND TRIM(ca.cae) <> '') OR ca.estado = 'en_proceso')",
        [cliente_id],
        |r| r.get(0),
    )?;
    // Si tiene saldo 0 se da de baja lógica; si mantiene saldo contable queda oculto vía anonimizado.
    let nuevo_activo = if cli.saldo_centavos == 0 {
        0_i64
    } else {
        1_i64
    };
    if tiene_facturas_cae > 0 {
        tx.execute(
            "UPDATE clientes
             SET telefono = '', email = '',
                 nota = 'Contacto suprimido (Ley 25.326; datos fiscales retenidos por CAE)',
                 limite_centavos = 0, activo = ?1, anonimizado = 1
             WHERE id = ?2",
            params![nuevo_activo, cliente_id],
        )?;
    } else {
        tx.execute(
            "UPDATE clientes
             SET nombre = ?1, documento = '', condicion_iva = 'consumidor_final',
                 telefono = '', email = '', direccion = '', nota = 'Datos suprimidos (Ley 25.326)',
                 limite_centavos = 0, activo = ?2, anonimizado = 1
             WHERE id = ?3",
            params![alias, nuevo_activo, cliente_id],
        )?;
    }
    tx.execute(
        "UPDATE ventas
         SET cliente_nombre = ?1
         WHERE cliente_id = ?2
           AND NOT EXISTS (
               SELECT 1 FROM cola_arca ca
               WHERE ca.venta_id = ventas.id
                 AND ((ca.estado = 'emitido' AND TRIM(ca.cae) <> '') OR ca.estado = 'en_proceso')
           )",
        params![alias, cliente_id],
    )?;
    tx.execute(
        "UPDATE presupuestos SET cliente_nombre = ?1 WHERE cliente_id = ?2",
        params![alias, cliente_id],
    )?;

    // M8: completar anonimización Ley 25.326 en auditoría, carritos activos y cola ARCA pendiente
    // sin corromper JSON ni comprobantes clase A pendientes de emisión.
    if !pii_original.is_empty() {
        let filas_aud: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, detalle FROM auditoria")?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        for (aud_id, detalle) in filas_aud {
            let limpio = sanitizar(&detalle);
            if limpio != detalle {
                tx.execute(
                    "UPDATE auditoria SET detalle = ?1 WHERE id = ?2",
                    params![limpio, aud_id],
                )?;
            }
        }
        let carritos: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, estado_json FROM carritos_activos")?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        for (car_id, estado_json) in carritos {
            if let Ok(mut valor) = serde_json::from_str::<serde_json::Value>(&estado_json) {
                if valor.get("cliente_id").and_then(|v| v.as_i64()) == Some(cliente_id) {
                    if let Some(obj) = valor.as_object_mut() {
                        obj.insert("cliente_id".to_string(), serde_json::Value::Null);
                    }
                }
                sanitizar_valor_json(&mut valor, &sanitizar);
                if let Ok(serializado) = serde_json::to_string(&valor) {
                    if serializado != estado_json {
                        tx.execute(
                            "UPDATE carritos_activos SET estado_json = ?1 WHERE id = ?2",
                            params![serializado, car_id],
                        )?;
                    }
                }
            }
        }
        let cola_pendiente: Vec<(i64, i64, String)> = if doc_match_valido {
            let mut stmt = tx.prepare(
                "SELECT id, tipo_comprobante, payload_json FROM cola_arca
                 WHERE estado = 'pendiente'
                   AND (doc_nro = ?1
                        OR venta_id IN (SELECT id FROM ventas WHERE cliente_id = ?2))",
            )?;
            let rows = stmt
                .query_map(params![doc_limpio, cliente_id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        } else {
            let mut stmt = tx.prepare(
                "SELECT id, tipo_comprobante, payload_json FROM cola_arca
                 WHERE estado = 'pendiente'
                   AND venta_id IN (SELECT id FROM ventas WHERE cliente_id = ?1)",
            )?;
            let rows = stmt
                .query_map(params![cliente_id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        for (cola_id, tipo_cbte, payload_json) in cola_pendiente {
            // Nunca degradar a Consumidor Final comprobantes clase A (1, 2, 3), ya que ARCA los rechaza.
            if matches!(tipo_cbte, 1..=3) {
                continue;
            }
            if let Ok(mut valor) = serde_json::from_str::<serde_json::Value>(&payload_json) {
                sanitizar_valor_json(&mut valor, &sanitizar);
                if let Ok(limpio) = serde_json::to_string(&valor) {
                    tx.execute(
                        "UPDATE cola_arca
                         SET payload_json = ?1, doc_nro = '0', doc_tipo = 99,
                             condicion_iva_receptor_id = 5
                         WHERE id = ?2 AND estado = 'pendiente'",
                        params![limpio, cola_id],
                    )?;
                }
            }
        }
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "cliente_anonimizar",
        "cliente",
        Some(cliente_id),
        &format!(
            "Anonimización Ley 25.326 cliente #{cliente_id} (facturas_cae={tiene_facturas_cae}): {motivo_l}"
        ),
    )?;
    tx.commit()?;
    obtener_cliente(conn, cliente_id)
}
