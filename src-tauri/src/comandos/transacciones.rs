//! Comandos IPC de Tauri para el core transaccional de Fase 2.

use rusqlite::OptionalExtension;
use tauri::State;

use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad;
use crate::transacciones::caja::{
    self, EntradaAbrirTurno, EntradaCerrarTurno, EntradaMovimientoCaja, TurnoCaja,
};
use crate::transacciones::carritos::{self, CarritoYEsperas, EstadoCarrito};
use crate::transacciones::clientes::{
    self, ClienteResumen, EntradaCliente, EntradaPagoCliente, ExportacionCliente, LibroCliente,
};
use crate::transacciones::devoluciones::{self, DevolucionResumen, EntradaDevolucion};
use crate::transacciones::medios_pago::{self, DenominacionEfectivo, MedioPago};
use crate::transacciones::presupuestos::{
    self, EntradaPresupuesto, PresupuestoDetalle, PresupuestoResumen,
};
use crate::transacciones::ventas::{
    self, EntradaConfirmarVenta, FiltroVentas, ProductoPos, VentaDetalle, VentaResumen,
};

/// Lista los medios de pago configurados dinámicamente (exige sesión si `!solo_activos`).
#[tauri::command]
pub fn listar_medios_pago(
    solo_activos: bool,
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<MedioPago>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        if !solo_activos {
            let _actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        }
        medios_pago::listar_medios_pago(conn, solo_activos)
    })
}

/// Lista las denominaciones de billetes/monedas para arqueo (requiere sesión válida).
#[tauri::command]
pub fn listar_denominaciones_efectivo(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<DenominacionEfectivo>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        medios_pago::listar_denominaciones_efectivo(conn)
    })
}

/// Lista productos activos para el catálogo rápido del POS.
#[tauri::command]
pub fn listar_productos_pos(
    token: Option<String>,
    busqueda: Option<String>,
    limite: Option<i64>,
    categoria_id: Option<i64>,
    ocultar_sin_stock: Option<bool>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<ProductoPos>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        ventas::listar_productos_pos(
            conn,
            &actor,
            busqueda.as_deref(),
            limite,
            categoria_id,
            ocultar_sin_stock,
        )
    })
}

/// Obtiene el carrito activo y los tickets en espera persistidos en SQLite.
#[tauri::command]
pub fn obtener_carrito_y_esperas(
    token: Option<String>,
    clave_sesion: String,
    bd: State<'_, BaseDatos>,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        let clave = carritos::clave_sesion_para_actor(&clave_sesion, actor.usuario_id);
        carritos::obtener_carrito_y_esperas(conn, &clave)
    })
}

/// Persiste el carrito activo actual.
#[tauri::command]
pub fn guardar_carrito_activo(
    token: Option<String>,
    clave_sesion: String,
    estado: EstadoCarrito,
    bd: State<'_, BaseDatos>,
) -> Result<(), ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        let clave = carritos::clave_sesion_para_actor(&clave_sesion, actor.usuario_id);
        carritos::guardar_carrito_activo(conn, &clave, &estado)
    })
}

/// Pone en espera el carrito actual y limpia el ticket activo.
#[tauri::command]
pub fn aparcar_carrito(
    token: Option<String>,
    clave_sesion: String,
    etiqueta: String,
    estado: EstadoCarrito,
    bd: State<'_, BaseDatos>,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        let clave = carritos::clave_sesion_para_actor(&clave_sesion, actor.usuario_id);
        carritos::aparcar_carrito(conn, &clave, &etiqueta, &estado)
    })
}

/// Retoma un ticket en espera.
#[tauri::command]
pub fn retomar_carrito(
    token: Option<String>,
    clave_sesion: String,
    espera_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        let clave = carritos::clave_sesion_para_actor(&clave_sesion, actor.usuario_id);
        carritos::retomar_carrito(conn, &clave, espera_id)
    })
}

/// Descarta un ticket en espera de forma atómica sin tocar el carrito activo (A2).
#[tauri::command]
pub fn descartar_carrito_espera(
    token: Option<String>,
    clave_sesion: String,
    espera_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        let clave = carritos::clave_sesion_para_actor(&clave_sesion, actor.usuario_id);
        carritos::descartar_espera(conn, &clave, espera_id)
    })
}

/// Confirma una venta en una única transacción ACID (requiere `pos.sell`).
/// Si `impresion_automatica` está activa y falla la impresora, NO revierte la venta e informa en `advertencia_impresion`.
/// La impresión TCP/Spooler se ejecuta en `spawn_blocking` fuera de `Mutex<Connection>` y del hilo IPC.
#[tauri::command]
pub async fn confirmar_venta(
    token: Option<String>,
    entrada: EntradaConfirmarVenta,
    bd: State<'_, BaseDatos>,
) -> Result<VentaDetalle, ErrorMostrador> {
    let (mut detalle, auto_print, cfg_imp) = bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "pos.sell")?;
        // P0-C: en un replay idempotente no reimprimir el ticket original.
        let clave_existente: bool = if let Some(ref clave) = entrada.idempotency_key {
            let existe: Option<i64> = conn
                .query_row(
                    "SELECT venta_id FROM ventas_idempotencia WHERE clave = ?1",
                    [clave.trim()],
                    |r| r.get(0),
                )
                .optional()?;
            existe.is_some()
        } else {
            false
        };
        let det = ventas::confirmar_venta(conn, &actor, &entrada)?;
        let perf = crate::db::perfil::obtener_perfil_completo(conn)?;
        let cfg = crate::impresion::escpos::obtener_config_impresora(conn)?;
        Ok((det, !clave_existente && perf.impresion_automatica, cfg))
    })?;
    if auto_print && cfg_imp.tipo_conexion != "navegador" {
        let venta_id = detalle.id;
        let bytes_res = bd
            .con_conexion(|conn| {
                crate::impresion::comprobante::obtener_comprobante_venta(conn, venta_id)
            })
            .map(|cmp| {
                let datos =
                    crate::impresion::comprobante::datos_ticket_desde_comprobante(&cmp, false);
                crate::impresion::escpos::generar_bytes_ticket(&datos, &cfg_imp)
            });
        let res_imp = match bytes_res {
            Ok(bytes) => {
                let cfg_envio = cfg_imp.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    crate::impresion::escpos::enviar_por_config(&cfg_envio, &bytes)
                })
                .await
                .map_err(|e| ErrorMostrador::Io(format!("Error en tarea de impresión: {e}")))
                .and_then(|r| r)
            }
            Err(err) => Err(err),
        };
        if let Err(err) = res_imp {
            detalle.advertencia_impresion = Some(format!(
                "La venta quedó registrada, pero no se pudo imprimir automáticamente: {err}"
            ));
        }
    }
    Ok(detalle)
}

/// Lista ventas con filtros combinables (requiere `sales.view`).
#[tauri::command]
pub fn listar_ventas(
    token: Option<String>,
    filtro: FiltroVentas,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<VentaResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.view")?;
        ventas::listar_ventas(conn, &actor, &filtro)
    })
}

/// Obtiene el detalle completo de un ticket de venta (requiere `sales.view`).
#[tauri::command]
pub fn obtener_venta_detalle(
    token: Option<String>,
    venta_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<VentaDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.view")?;
        ventas::obtener_venta_detalle(conn, &actor, venta_id)
    })
}

/// Anula una venta sin devoluciones previas (requiere `sales.void`).
#[tauri::command]
pub fn anular_venta(
    token: Option<String>,
    venta_id: i64,
    motivo: String,
    bd: State<'_, BaseDatos>,
) -> Result<VentaDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.void")?;
        ventas::anular_venta(conn, &actor, venta_id, &motivo)
    })
}

/// Registra una devolución parcial o total prorrateada (requiere `sales.return`).
#[tauri::command]
pub fn registrar_devolucion(
    token: Option<String>,
    entrada: EntradaDevolucion,
    bd: State<'_, BaseDatos>,
) -> Result<DevolucionResumen, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.return")?;
        devoluciones::registrar_devolucion(conn, &actor, &entrada)
    })
}

/// Lista el historial de devoluciones (requiere `sales.view`; enmascara costos sin `catalog.see_cost`).
#[tauri::command]
pub fn listar_devoluciones(
    token: Option<String>,
    limite: Option<i64>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<DevolucionResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.view")?;
        devoluciones::listar_devoluciones(conn, &actor, limite)
    })
}

/// Obtiene el turno de caja abierto actualmente (si existe).
#[tauri::command]
pub fn obtener_turno_activo(
    token: Option<String>,
    bd: State<'_, BaseDatos>,
) -> Result<Option<TurnoCaja>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        caja::obtener_turno_activo(conn, &actor)
    })
}

/// Abre un nuevo turno de caja (requiere `cash.open`).
#[tauri::command]
pub fn abrir_turno(
    token: Option<String>,
    entrada: EntradaAbrirTurno,
    bd: State<'_, BaseDatos>,
) -> Result<TurnoCaja, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "cash.open")?;
        caja::abrir_turno(conn, &actor, &entrada)
    })
}

/// Registra un ingreso, egreso o retiro manual en caja (requiere `cash.movement`).
#[tauri::command]
pub fn registrar_movimiento_caja(
    token: Option<String>,
    entrada: EntradaMovimientoCaja,
    bd: State<'_, BaseDatos>,
) -> Result<TurnoCaja, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "cash.movement")?;
        caja::registrar_movimiento_caja(conn, &actor, &entrada)
    })
}

/// Anula un movimiento manual de un turno abierto (requiere `cash.movement`).
#[tauri::command]
pub fn anular_movimiento_caja(
    token: Option<String>,
    movimiento_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<TurnoCaja, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "cash.movement")?;
        caja::anular_movimiento_caja(conn, &actor, movimiento_id)
    })
}

/// Cierra el turno de caja activo con conteo por billetes o monto directo (requiere `cash.close`).
/// Si `respaldar_al_cerrar_turno` está activo, dispara el respaldo **fuera del lock SQLite** y del hilo principal.
#[tauri::command]
pub async fn cerrar_turno(
    token: Option<String>,
    entrada: EntradaCerrarTurno,
    bd: State<'_, BaseDatos>,
) -> Result<TurnoCaja, ErrorMostrador> {
    let dir = bd.dir_datos().to_path_buf();
    let (turno, debe_respaldar) = bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "cash.close")?;
        let turno = caja::cerrar_turno(conn, &actor, &entrada)?;
        let respaldar = crate::reportes::respaldos::obtener_config_respaldo(conn)
            .map(|cfg| cfg.respaldar_al_cerrar_turno)
            .unwrap_or(false);
        Ok((turno, respaldar))
    })?;
    if debe_respaldar {
        let bd_clon = bd.inner().clone();
        let dir_log = dir.clone();
        let res_bk = tauri::async_runtime::spawn_blocking(move || {
            crate::reportes::respaldos::crear_respaldo_comprimido_sin_lock(&bd_clon, &dir)
        })
        .await;
        match res_bk {
            Ok(Ok(_)) => {}
            Ok(Err(err)) => {
                crate::logging::escribir_log_archivo(
                    &dir_log,
                    "WARN",
                    "respaldos",
                    &format!("Advertencia al respaldar tras cierre de turno: {err}"),
                );
            }
            Err(err) => {
                crate::logging::escribir_log_archivo(
                    &dir_log,
                    "WARN",
                    "respaldos",
                    &format!("Fallo en tarea de respaldo post-cierre de turno: {err}"),
                );
            }
        }
    }
    Ok(turno)
}

/// Lista los últimos turnos de caja (requiere `sales.view`, `cash.open` o `reports.view`, `BE-06`).
#[tauri::command]
pub fn listar_turnos(
    token: Option<String>,
    limite: Option<i64>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<TurnoCaja>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("sales.view")
            && !actor.tiene_permiso("cash.open")
            && !actor.tiene_permiso("reports.view")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar turnos de caja.".to_string(),
            ));
        }
        caja::listar_turnos(conn, &actor, limite)
    })
}

/// Lista clientes activos (requiere `pos.sell`, `customers.manage` o `quotes.manage`, `BE-06`).
#[tauri::command]
pub fn listar_clientes(
    token: Option<String>,
    busqueda: Option<String>,
    solo_con_deuda: bool,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<ClienteResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("pos.sell")
            && !actor.tiene_permiso("customers.manage")
            && !actor.tiene_permiso("quotes.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar clientes.".to_string(),
            ));
        }
        clientes::listar_clientes(conn, busqueda.as_deref(), solo_con_deuda)
    })
}

/// Crea o actualiza un cliente (requiere `customers.manage`).
#[tauri::command]
pub fn guardar_cliente(
    token: Option<String>,
    entrada: EntradaCliente,
    bd: State<'_, BaseDatos>,
) -> Result<ClienteResumen, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "customers.manage")?;
        clientes::guardar_cliente(conn, &actor, &entrada)
    })
}

/// Obtiene el libro de cuenta corriente conciliado (requiere `customers.manage` o `audit.view`, `BE-06`).
#[tauri::command]
pub fn obtener_libro_cliente(
    token: Option<String>,
    cliente_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<LibroCliente, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("customers.manage")
            && !actor.tiene_permiso("audit.view")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar cuentas corrientes.".to_string(),
            ));
        }
        clientes::obtener_libro_cliente(conn, cliente_id)
    })
}

/// Exporta los datos personales y el historial asociado de un cliente (Ley 25.326; requiere `audit.view`, `BED-020`).
#[tauri::command]
pub fn exportar_datos_cliente(
    token: Option<String>,
    cliente_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<ExportacionCliente, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "audit.view")?;
        clientes::exportar_datos_cliente(conn, &actor, cliente_id)
    })
}

/// Anonimiza los datos personales de un cliente preservando integridad contable (Ley 25.326; requiere `config.manage`, `BED-020`).
#[tauri::command]
pub fn anonimizar_cliente(
    token: Option<String>,
    cliente_id: i64,
    motivo: String,
    bd: State<'_, BaseDatos>,
) -> Result<ClienteResumen, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "config.manage")?;
        clientes::anonimizar_cliente(conn, &actor, cliente_id, &motivo)
    })
}

/// Registra un cobro o seña a cuenta de un cliente (requiere `customers.manage`).
#[tauri::command]
pub fn registrar_pago_cliente(
    token: Option<String>,
    entrada: EntradaPagoCliente,
    bd: State<'_, BaseDatos>,
) -> Result<LibroCliente, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "customers.manage")?;
        clientes::registrar_pago_cliente(conn, &actor, &entrada)
    })
}

/// Anula un cobro o seña de cliente por ID exacto (requiere `sales.void`).
#[tauri::command]
pub fn anular_pago_cliente(
    token: Option<String>,
    movimiento_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<LibroCliente, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "sales.void")?;
        clientes::anular_pago_cliente(conn, &actor, movimiento_id)
    })
}

/// Lista presupuestos con cálculo real de vencimiento (requiere `quotes.manage`).
#[tauri::command]
pub fn listar_presupuestos(
    token: Option<String>,
    estado: Option<String>,
    limite: Option<i64>,
    bd: State<'_, BaseDatos>,
) -> Result<Vec<PresupuestoResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::listar_presupuestos(conn, estado.as_deref(), limite)
    })
}

/// Obtiene el detalle completo de un presupuesto (oculta costos sin `catalog.see_cost`).
#[tauri::command]
pub fn obtener_presupuesto(
    token: Option<String>,
    presupuesto_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::obtener_presupuesto(conn, &actor, presupuesto_id)
    })
}

/// Crea o actualiza un presupuesto (requiere `quotes.manage`).
#[tauri::command]
pub fn guardar_presupuesto(
    token: Option<String>,
    entrada: EntradaPresupuesto,
    bd: State<'_, BaseDatos>,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::guardar_presupuesto(conn, &actor, &entrada)
    })
}

/// Reabre un presupuesto convertido (requiere `quotes.manage`).
#[tauri::command]
pub fn reabrir_presupuesto(
    token: Option<String>,
    presupuesto_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<PresupuestoDetalle, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::reabrir_presupuesto(conn, &actor, presupuesto_id)
    })
}

/// Elimina un presupuesto (requiere `quotes.manage`).
#[tauri::command]
pub fn eliminar_presupuesto(
    token: Option<String>,
    presupuesto_id: i64,
    bd: State<'_, BaseDatos>,
) -> Result<(), ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::eliminar_presupuesto(conn, &actor, presupuesto_id)
    })
}

/// Prepara un presupuesto para cargarse en el carrito del POS.
#[tauri::command]
pub fn preparar_conversion_presupuesto(
    token: Option<String>,
    presupuesto_id: i64,
    refrescar_precios: bool,
    forzar_vencido: bool,
    bd: State<'_, BaseDatos>,
) -> Result<EstadoCarrito, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = seguridad::exigir_permiso(conn, token.as_deref(), "quotes.manage")?;
        presupuestos::preparar_conversion_presupuesto(
            conn,
            &actor,
            presupuesto_id,
            refrescar_precios,
            forzar_vencido,
        )
    })
}
