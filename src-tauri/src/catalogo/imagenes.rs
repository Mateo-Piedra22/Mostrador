//! Procesamiento seguro de imágenes de catálogo en WebP pure-Rust (strip EXIF/GPS, deduplicación SHA-256).

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine as _};
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, ImageReader};
use image_webp::{ColorType as WebpColorType, EncoderParams, WebPEncoder};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

const MAX_INPUT_BYTES: usize = 10 * 1024 * 1024; // 10 MiB
const MAX_DIMENSION_PX: u32 = 8192;
const THUMB_MAX_PX: u32 = 160;
const FULL_MAX_PX: u32 = 800;
const THUMB_BUDGET_BYTES: usize = 25 * 1024;
const FULL_BUDGET_BYTES: usize = 120 * 1024;

/// Resultado devuelto al frontend tras guardar y optimizar una imagen de catálogo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImagenGuardada {
    /// Hash SHA-256 (hex en minúscula) del archivo WebP canónico.
    pub hash: String,
    /// Texto alternativo validado o autogenerado.
    pub alt: String,
    /// Tamaño en bytes de la miniatura (`160×160` máx.).
    pub thumb_bytes: usize,
    /// Tamaño en bytes de la versión completa (`800×800` máx.).
    pub full_bytes: usize,
    /// `true` si ya existía en disco una imagen idéntica (deduplicada).
    pub deduplicada: bool,
}

fn detectar_formato_por_magic(bytes: &[u8]) -> Result<ImageFormat, ErrorMostrador> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Ok(ImageFormat::Jpeg);
    }
    if bytes.len() >= 8 && bytes[..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
        return Ok(ImageFormat::Png);
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Ok(ImageFormat::WebP);
    }
    Err(ErrorMostrador::Validacion(
        "Formato de imagen no permitido. Subí un archivo JPEG, PNG o WebP válido (no se admite SVG, HTML, GIF ni ejecutables)."
            .to_string(),
    ))
}

fn decodificar_base64_imagen(raw: &str) -> Result<Vec<u8>, ErrorMostrador> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "No se recibieron bytes de imagen.".to_string(),
        ));
    }
    let payload = if let Some((_, b64)) = limpio.split_once(";base64,") {
        b64.trim()
    } else {
        limpio
    };
    // Tope previo conservador para evitar alocar buffers gigantes antes de decodificar
    if payload.len() > (MAX_INPUT_BYTES / 3) * 4 + 16 {
        return Err(ErrorMostrador::Validacion(
            "La imagen supera el tamaño máximo permitido (10 MiB).".to_string(),
        ));
    }
    let bytes = BASE64_STD.decode(payload).map_err(|_| {
        ErrorMostrador::Validacion("Contenido base64 de imagen inválido.".to_string())
    })?;
    if bytes.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "La imagen está vacía.".to_string(),
        ));
    }
    if bytes.len() > MAX_INPUT_BYTES {
        return Err(ErrorMostrador::Validacion(
            "La imagen supera el tamaño máximo permitido (10 MiB).".to_string(),
        ));
    }
    Ok(bytes)
}

fn redimensionar_y_codificar_webp(
    img: &DynamicImage,
    max_px: u32,
    calidad_inicial: u8,
    presupuesto_bytes: usize,
) -> Result<Vec<u8>, ErrorMostrador> {
    let redim = if img.width() > max_px || img.height() > max_px {
        img.resize(max_px, max_px, FilterType::Lanczos3)
    } else {
        img.clone()
    };
    let tiene_alfa = redim.color().has_alpha();
    let (pixels, color) = if tiene_alfa {
        let rgba = redim.to_rgba8();
        (rgba.into_raw(), WebpColorType::Rgba8)
    } else {
        let rgb = redim.to_rgb8();
        (rgb.into_raw(), WebpColorType::Rgb8)
    };
    let w = redim.width();
    let h = redim.height();

    // Re-codificación pura desde buffer de píxeles = 100% libre de EXIF, GPS, XMP e ICC.
    let mut calidad = calidad_inicial;
    loop {
        let mut out = Vec::new();
        let mut encoder = WebPEncoder::new(&mut out);
        let mut params = EncoderParams::default();
        params.use_lossy = true;
        params.lossy_quality = calidad;
        encoder.set_params(params);
        encoder
            .encode(&pixels, w, h, color)
            .map_err(|e| ErrorMostrador::Validacion(format!("No se pudo codificar WebP: {e}")))?;

        if out.len() <= presupuesto_bytes || calidad <= 30 {
            return Ok(out);
        }
        calidad = calidad.saturating_sub(14);
    }
}

fn sanitizar_hash_hex(hash: &str) -> Result<String, ErrorMostrador> {
    let limpio = hash.trim().to_ascii_lowercase();
    if limpio.len() != 64 || !limpio.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ErrorMostrador::Validacion(
            "Hash de imagen inválido.".to_string(),
        ));
    }
    Ok(limpio)
}

fn ruta_imagen(dir_datos: &Path, hash: &str, variante: &str) -> Result<PathBuf, ErrorMostrador> {
    let h = sanitizar_hash_hex(hash)?;
    let suf = match variante.trim().to_ascii_lowercase().as_str() {
        "thumb" => "thumb",
        "full" => "full",
        _ => {
            return Err(ErrorMostrador::Validacion(
                "Variante de imagen inválida (use 'thumb' o 'full').".to_string(),
            ));
        }
    };
    Ok(dir_datos.join("imagenes").join(format!("{h}_{suf}.webp")))
}

/// Decodifica, valida magic bytes, elimina metadatos EXIF/GPS, redimensiona a `160` y `800` px
/// y persiste en `<dir_datos>/imagenes/<sha256>_{thumb,full}.webp`.
pub fn procesar_y_guardar_imagen(
    dir_datos: &Path,
    bytes_base64: &str,
) -> Result<(String, usize, usize, bool), ErrorMostrador> {
    let raw = decodificar_base64_imagen(bytes_base64)?;
    let formato = detectar_formato_por_magic(&raw)?;

    let mut reader = ImageReader::new(std::io::Cursor::new(&raw));
    reader.set_format(formato);
    // BED-021: aplicar límites estrictos ANTES de decode() para mitigar bombas de descompresión.
    let mut limites = image::Limits::default();
    limites.max_image_width = Some(MAX_DIMENSION_PX);
    limites.max_image_height = Some(MAX_DIMENSION_PX);
    limites.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limites);
    let img = reader.decode().map_err(|e| {
        ErrorMostrador::Validacion(format!("No se pudo decodificar la imagen: {e}"))
    })?;

    if img.width() == 0
        || img.height() == 0
        || img.width() > MAX_DIMENSION_PX
        || img.height() > MAX_DIMENSION_PX
    {
        return Err(ErrorMostrador::Validacion(format!(
            "Dimensiones de imagen fuera de rango (máximo {MAX_DIMENSION_PX}×{MAX_DIMENSION_PX} px)."
        )));
    }

    let thumb_webp = redimensionar_y_codificar_webp(&img, THUMB_MAX_PX, 78, THUMB_BUDGET_BYTES)?;
    let full_webp = redimensionar_y_codificar_webp(&img, FULL_MAX_PX, 80, FULL_BUDGET_BYTES)?;

    let mut hasher = Sha256::new();
    hasher.update(&full_webp);
    let hash = hex::encode(hasher.finalize());

    let dir_img = dir_datos.join("imagenes");
    fs::create_dir_all(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de imágenes: {e}")))?;

    let ruta_thumb = dir_img.join(format!("{hash}_thumb.webp"));
    let ruta_full = dir_img.join(format!("{hash}_full.webp"));

    let deduplicada = ruta_thumb.exists() && ruta_full.exists();
    if !deduplicada {
        fs::write(&ruta_thumb, &thumb_webp)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo guardar miniatura WebP: {e}")))?;
        fs::write(&ruta_full, &full_webp)
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo guardar imagen WebP: {e}")))?;
    }

    Ok((hash, thumb_webp.len(), full_webp.len(), deduplicada))
}

fn construir_alt(alt_raw: Option<&str>, nombre: &str, variante: &str) -> String {
    let provisto = alt_raw.unwrap_or("").trim();
    if !provisto.is_empty() {
        return provisto.chars().take(160).collect();
    }
    let var = variante.trim();
    if var.is_empty() {
        nombre.trim().chars().take(160).collect()
    } else {
        format!("{} — {var}", nombre.trim())
            .chars()
            .take(160)
            .collect()
    }
}

/// Asocia una imagen WebP optimizada a un producto ejecutando decodificación, redimensionado,
/// compresión WebP y escritura a disco **fuera** del `Mutex<Connection>`.
pub fn guardar_imagen_producto_sin_lock(
    bd: &crate::db::BaseDatos,
    actor: &ContextoSesion,
    dir_datos: &Path,
    producto_id: i64,
    bytes_base64: &str,
    alt: Option<&str>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let prod: Option<(String, String)> = bd.con_conexion(|conn| {
        Ok(conn
            .query_row(
                "SELECT nombre, variante FROM productos WHERE id = ?1",
                [producto_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    })?;
    let Some((nombre, variante)) = prod else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{producto_id}"
        )));
    };

    let (hash, thumb_bytes, full_bytes, deduplicada) =
        procesar_y_guardar_imagen(dir_datos, bytes_base64)?;
    let alt_final = construir_alt(alt, &nombre, &variante);

    bd.con_conexion(|conn| {
        let filas = conn.execute(
            "UPDATE productos SET imagen_hash = ?1, imagen_alt = ?2, actualizado_en = ?3 WHERE id = ?4",
            params![hash, alt_final, ahora_local_iso(), producto_id],
        )?;
        if filas == 0 {
            return Err(ErrorMostrador::NoEncontrado(format!(
                "Producto #{producto_id}"
            )));
        }
        seguridad::registrar_auditoria(
            conn,
            Some(actor),
            "imagen_producto_guardar",
            "producto",
            Some(producto_id),
            &format!(
                "Imagen WebP guardada (hash={}, dedup={deduplicada})",
                &hash[..12]
            ),
        )
    })?;

    Ok(ImagenGuardada {
        hash,
        alt: alt_final,
        thumb_bytes,
        full_bytes,
        deduplicada,
    })
}

/// Asocia una imagen WebP optimizada a un producto.
pub fn guardar_imagen_producto(
    conn: &Connection,
    actor: &ContextoSesion,
    dir_datos: &Path,
    producto_id: i64,
    bytes_base64: &str,
    alt: Option<&str>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let prod: Option<(String, String)> = conn
        .query_row(
            "SELECT nombre, variante FROM productos WHERE id = ?1",
            [producto_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((nombre, variante)) = prod else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{producto_id}"
        )));
    };

    let (hash, thumb_bytes, full_bytes, deduplicada) =
        procesar_y_guardar_imagen(dir_datos, bytes_base64)?;
    let alt_final = construir_alt(alt, &nombre, &variante);

    conn.execute(
        "UPDATE productos SET imagen_hash = ?1, imagen_alt = ?2, actualizado_en = ?3 WHERE id = ?4",
        params![hash, alt_final, ahora_local_iso(), producto_id],
    )?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "imagen_producto_guardar",
        "producto",
        Some(producto_id),
        &format!(
            "Imagen WebP guardada (hash={}, dedup={deduplicada})",
            &hash[..12]
        ),
    )?;

    Ok(ImagenGuardada {
        hash,
        alt: alt_final,
        thumb_bytes,
        full_bytes,
        deduplicada,
    })
}

/// Asocia una imagen WebP optimizada a una variante ejecutando decodificación, redimensionado,
/// compresión WebP y escritura a disco **fuera** del `Mutex<Connection>`.
pub fn guardar_imagen_variante_sin_lock(
    bd: &crate::db::BaseDatos,
    actor: &ContextoSesion,
    dir_datos: &Path,
    variante_id: i64,
    bytes_base64: &str,
    alt: Option<&str>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let var_row: Option<(String, String)> = bd.con_conexion(|conn| {
        Ok(conn
            .query_row(
                "SELECT p.nombre, v.sku_variante
                 FROM producto_variantes v
                 JOIN productos p ON p.id = v.producto_id
                 WHERE v.id = ?1",
                [variante_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    })?;
    let Some((nombre, sku_var)) = var_row else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Variante #{variante_id}"
        )));
    };

    let (hash, thumb_bytes, full_bytes, deduplicada) =
        procesar_y_guardar_imagen(dir_datos, bytes_base64)?;
    let alt_final = construir_alt(alt, &nombre, &sku_var);

    bd.con_conexion(|conn| {
        let filas = conn.execute(
            "UPDATE producto_variantes SET imagen_hash = ?1, imagen_alt = ?2 WHERE id = ?3",
            params![hash, alt_final, variante_id],
        )?;
        if filas == 0 {
            return Err(ErrorMostrador::NoEncontrado(format!(
                "Variante #{variante_id}"
            )));
        }
        seguridad::registrar_auditoria(
            conn,
            Some(actor),
            "imagen_variante_guardar",
            "producto_variante",
            Some(variante_id),
            &format!("Imagen WebP de variante guardada (hash={})", &hash[..12]),
        )
    })?;

    Ok(ImagenGuardada {
        hash,
        alt: alt_final,
        thumb_bytes,
        full_bytes,
        deduplicada,
    })
}

/// Asocia una imagen WebP optimizada a una variante de producto.
pub fn guardar_imagen_variante(
    conn: &Connection,
    actor: &ContextoSesion,
    dir_datos: &Path,
    variante_id: i64,
    bytes_base64: &str,
    alt: Option<&str>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let var_row: Option<(String, String)> = conn
        .query_row(
            "SELECT p.nombre, v.sku_variante
             FROM producto_variantes v
             JOIN productos p ON p.id = v.producto_id
             WHERE v.id = ?1",
            [variante_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((nombre, sku_var)) = var_row else {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Variante #{variante_id}"
        )));
    };

    let (hash, thumb_bytes, full_bytes, deduplicada) =
        procesar_y_guardar_imagen(dir_datos, bytes_base64)?;
    let alt_final = construir_alt(alt, &nombre, &sku_var);

    conn.execute(
        "UPDATE producto_variantes SET imagen_hash = ?1, imagen_alt = ?2 WHERE id = ?3",
        params![hash, alt_final, variante_id],
    )?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "imagen_variante_guardar",
        "producto_variante",
        Some(variante_id),
        &format!("Imagen WebP de variante guardada (hash={})", &hash[..12]),
    )?;

    Ok(ImagenGuardada {
        hash,
        alt: alt_final,
        thumb_bytes,
        full_bytes,
        deduplicada,
    })
}

/// Quita la referencia de imagen de un producto (los archivos huérfanos se limpian con `limpiar_imagenes_huerfanas`).
pub fn eliminar_imagen_producto(conn: &Connection, producto_id: i64) -> Result<(), ErrorMostrador> {
    let filas = conn.execute(
        "UPDATE productos SET imagen_hash = '', imagen_alt = '', actualizado_en = ?1 WHERE id = ?2",
        params![ahora_local_iso(), producto_id],
    )?;
    if filas == 0 {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Producto #{producto_id}"
        )));
    }
    Ok(())
}

/// Quita la referencia de imagen de una variante de producto.
pub fn eliminar_imagen_variante(conn: &Connection, variante_id: i64) -> Result<(), ErrorMostrador> {
    let filas = conn.execute(
        "UPDATE producto_variantes SET imagen_hash = '', imagen_alt = '' WHERE id = ?1",
        [variante_id],
    )?;
    if filas == 0 {
        return Err(ErrorMostrador::NoEncontrado(format!(
            "Variante #{variante_id}"
        )));
    }
    Ok(())
}

/// Devuelve la imagen WebP solicitada como `data:image/webp;base64,...` (sin ampliar CSP).
pub fn obtener_imagen_data_url(
    dir_datos: &Path,
    hash: &str,
    variante: &str,
) -> Result<String, ErrorMostrador> {
    let ruta = ruta_imagen(dir_datos, hash, variante)?;
    if !ruta.exists() {
        return Err(ErrorMostrador::NoEncontrado(
            "Imagen solicitada".to_string(),
        ));
    }
    let bytes = fs::read(&ruta)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer imagen WebP: {e}")))?;
    Ok(format!(
        "data:image/webp;base64,{}",
        BASE64_STD.encode(bytes)
    ))
}

/// Elimina archivos WebP en `<dir_datos>/imagenes/` que no estén referenciados por productos ni variantes.
pub fn limpiar_imagenes_huerfanas(
    conn: &Connection,
    dir_datos: &Path,
) -> Result<usize, ErrorMostrador> {
    let dir_img = dir_datos.join("imagenes");
    if !dir_img.exists() {
        return Ok(0);
    }
    let mut activos = HashSet::new();
    let mut stmt_p =
        conn.prepare("SELECT DISTINCT imagen_hash FROM productos WHERE TRIM(imagen_hash) <> ''")?;
    for h in stmt_p.query_map([], |r| r.get::<_, String>(0))? {
        activos.insert(h?.to_ascii_lowercase());
    }
    let mut stmt_v = conn.prepare(
        "SELECT DISTINCT imagen_hash FROM producto_variantes WHERE TRIM(imagen_hash) <> ''",
    )?;
    for h in stmt_v.query_map([], |r| r.get::<_, String>(0))? {
        activos.insert(h?.to_ascii_lowercase());
    }

    let mut eliminados = 0_usize;
    let entries = fs::read_dir(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer carpeta de imágenes: {e}")))?;
    for entry in entries.flatten() {
        let ruta = entry.path();
        if !ruta.is_file() {
            continue;
        }
        let nombre = ruta
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        let hash_opt = nombre
            .strip_suffix("_thumb.webp")
            .or_else(|| nombre.strip_suffix("_full.webp"));
        if let Some(h) = hash_opt {
            if !activos.contains(h) {
                fs::remove_file(&ruta).map_err(|e| {
                    ErrorMostrador::Io(format!("No se pudo eliminar imagen huérfana: {e}"))
                })?;
                eliminados += 1;
            }
        }
    }
    Ok(eliminados)
}
