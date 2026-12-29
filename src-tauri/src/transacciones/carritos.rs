//! Persistencia de carrito activo y tickets en espera en SQLite.
//!
//! Cada línea posee un `linea_id` único para evitar errores de índice posicional
//! ante clics rápidos en la caja.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Línea individual dentro de un carrito o ticket en espera.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineaCarrito {
    /// Identificador único estable dentro del carrito (evita colisiones por índice).
    pub linea_id: String,
    /// ID del producto (`None` si es un ítem libre / servicio rápido).
    pub producto_id: Option<i64>,
    /// ID de variante seleccionada (A4).
    #[serde(default)]
    pub variante_id: Option<i64>,
    /// ID de la serie seleccionada para esta línea (A4).
    #[serde(default)]
    pub serie_id: Option<i64>,
    /// Número de serie legible seleccionado (A4).
    #[serde(default)]
    pub serie: String,
    /// SKU o código interno.
    pub sku: String,
    /// Nombre visible.
    pub nombre: String,
    /// Variante o presentación.
    pub variante: String,
    /// Unidad de medida (`u.`, `kg`, `lt`, `m`, etc.).
    pub unidad: String,
    /// Cantidad en milésimas.
    pub cantidad_milli: i64,
    /// Precio unitario actual en centavos.
    pub precio_unit_centavos: i64,
    /// Precio original del catálogo al agregar la línea.
    pub precio_orig_centavos: i64,
    /// Costo unitario de reposición (`None` si el actor no tiene `catalog.see_cost`).
    #[serde(default)]
    pub costo_unit_centavos: Option<i64>,
    /// Alícuota de IVA en basis points (`2100` = 21%, `1050` = 10,5%).
    pub alicuota_iva_bps: u32,
    /// Nota opcional de la línea.
    #[serde(default)]
    pub nota: String,
}

/// Estado completo serializable del carrito activo.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EstadoCarrito {
    /// Líneas cargadas en el ticket actual.
    #[serde(default)]
    pub lineas: Vec<LineaCarrito>,
    /// Descuento manual global en basis points.
    #[serde(default)]
    pub descuento_bps: u32,
    /// Cliente seleccionado (opcional).
    #[serde(default)]
    pub cliente_id: Option<i64>,
    /// Nota libre del ticket.
    #[serde(default)]
    pub nota: String,
    /// Presupuesto origen si el ticket fue convertido desde uno guardado.
    #[serde(default)]
    pub presupuesto_origen_id: Option<i64>,
}

/// Ticket aparcado en espera.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarritoEspera {
    /// ID en la tabla `carritos_activos`.
    pub id: i64,
    /// Etiqueta descriptiva asignada por el cajero.
    pub etiqueta: String,
    /// Fecha/hora de última actualización.
    pub actualizado_en: String,
    /// Contenido del carrito en espera.
    pub estado: EstadoCarrito,
}

/// Respuesta combinada con el carrito actual y todos los tickets en espera.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarritoYEsperas {
    /// Carrito activo de la terminal.
    pub activo: EstadoCarrito,
    /// Tickets en espera persistidos.
    pub esperas: Vec<CarritoEspera>,
}

/// Deriva la clave de sesión de carrito ligada al usuario autenticado (M7).
/// Evita que otro usuario con permiso de venta acceda o pise el carrito ajeno conociendo la clave.
#[must_use]
pub fn clave_sesion_para_actor(clave_sesion: &str, usuario_id: i64) -> String {
    format!("u{usuario_id}:{}", clave_sesion.trim())
}

/// Recupera el carrito activo y los tickets en espera de una terminal o usuario.
pub fn obtener_carrito_y_esperas(
    conn: &Connection,
    clave_sesion: &str,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    let activo_json: Option<String> = conn
        .query_row(
            "SELECT estado_json FROM carritos_activos
             WHERE clave_sesion = ?1 AND es_espera = 0
             ORDER BY id DESC LIMIT 1",
            [clave_sesion],
            |r| r.get(0),
        )
        .optional()?;

    let activo: EstadoCarrito = match activo_json {
        Some(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        None => EstadoCarrito::default(),
    };

    let mut stmt = conn.prepare(
        "SELECT id, etiqueta, actualizado_en, estado_json
         FROM carritos_activos
         WHERE clave_sesion = ?1 AND es_espera = 1
         ORDER BY id DESC",
    )?;
    let filas = stmt.query_map([clave_sesion], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
        ))
    })?;

    let mut esperas = Vec::new();
    for f in filas {
        let (id, etiqueta, actualizado_en, raw) = f?;
        let estado: EstadoCarrito = serde_json::from_str(&raw).unwrap_or_default();
        esperas.push(CarritoEspera {
            id,
            etiqueta,
            actualizado_en,
            estado,
        });
    }

    Ok(CarritoYEsperas { activo, esperas })
}

/// Guarda o reemplaza el carrito activo de una sesión.
pub fn guardar_carrito_activo(
    conn: &Connection,
    clave_sesion: &str,
    estado: &EstadoCarrito,
) -> Result<(), ErrorMostrador> {
    let json = serde_json::to_string(estado)?;
    let ahora = ahora_local_iso();
    let existente: Option<i64> = conn
        .query_row(
            "SELECT id FROM carritos_activos WHERE clave_sesion = ?1 AND es_espera = 0 LIMIT 1",
            [clave_sesion],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = existente {
        conn.execute(
            "UPDATE carritos_activos SET estado_json = ?1, actualizado_en = ?2 WHERE id = ?3",
            params![json, ahora, id],
        )?;
    } else {
        conn.execute(
            "INSERT INTO carritos_activos (clave_sesion, etiqueta, estado_json, es_espera, actualizado_en)
             VALUES (?1, '', ?2, 0, ?3)",
            params![clave_sesion, json, ahora],
        )?;
    }
    Ok(())
}

/// Limpia el carrito activo de una sesión (tras confirmar una venta).
pub fn limpiar_carrito_activo(conn: &Connection, clave_sesion: &str) -> Result<(), ErrorMostrador> {
    guardar_carrito_activo(conn, clave_sesion, &EstadoCarrito::default())
}

/// Pone en espera el carrito recibido y limpia el carrito activo.
pub fn aparcar_carrito(
    conn: &Connection,
    clave_sesion: &str,
    etiqueta: &str,
    estado: &EstadoCarrito,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    if !estado.lineas.is_empty() {
        let json = serde_json::to_string(estado)?;
        let ahora = ahora_local_iso();
        let label = if etiqueta.trim().is_empty() {
            format!("Espera {}", ahora.get(11..16).unwrap_or("00:00"))
        } else {
            etiqueta.trim().to_string()
        };
        conn.execute(
            "INSERT INTO carritos_activos (clave_sesion, etiqueta, estado_json, es_espera, actualizado_en)
             VALUES (?1, ?2, ?3, 1, ?4)",
            params![clave_sesion, label, json, ahora],
        )?;
        limpiar_carrito_activo(conn, clave_sesion)?;
    }
    obtener_carrito_y_esperas(conn, clave_sesion)
}

/// Retoma un ticket en espera de forma atómica; si el carrito activo tenía ítems, lo aparca automáticamente.
pub fn retomar_carrito(
    conn: &mut Connection,
    clave_sesion: &str,
    espera_id: i64,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    let tx = conn.transaction()?;
    let raw_opt: Option<String> = tx
        .query_row(
            "SELECT estado_json FROM carritos_activos
             WHERE id = ?1 AND clave_sesion = ?2 AND es_espera = 1",
            params![espera_id, clave_sesion],
            |r| r.get(0),
        )
        .optional()?;
    let Some(raw) = raw_opt else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Ticket en espera #{espera_id}"
        )));
    };
    let retomado: EstadoCarrito = serde_json::from_str(&raw)?;
    let actual = obtener_carrito_y_esperas(&tx, clave_sesion)?.activo;
    if !actual.lineas.is_empty() {
        let _guardado = aparcar_carrito(&tx, clave_sesion, "Auto-espera", &actual)?;
    }
    tx.execute("DELETE FROM carritos_activos WHERE id = ?1", [espera_id])?;
    guardar_carrito_activo(&tx, clave_sesion, &retomado)?;
    let resultado = obtener_carrito_y_esperas(&tx, clave_sesion)?;
    tx.commit()?;
    Ok(resultado)
}

/// Descarta un ticket en espera.
pub fn descartar_espera(
    conn: &Connection,
    clave_sesion: &str,
    espera_id: i64,
) -> Result<CarritoYEsperas, ErrorMostrador> {
    conn.execute(
        "DELETE FROM carritos_activos WHERE id = ?1 AND clave_sesion = ?2 AND es_espera = 1",
        params![espera_id, clave_sesion],
    )?;
    obtener_carrito_y_esperas(conn, clave_sesion)
}
