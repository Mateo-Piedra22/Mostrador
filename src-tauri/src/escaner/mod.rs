//! Subsistema de escáner USB HID v2 y escáner móvil LAN por QR (Vía A HTTPS + Vía B HTTP fallback).

pub mod certificados;
pub mod servidor;
pub mod webapp_movil;

use std::collections::HashSet;
use std::io::Cursor;
use std::net::IpAddr;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use image::{DynamicImage, ImageFormat, ImageReader, Limits};
use image_webp::{ColorType as WebpColorType, EncoderParams, WebPEncoder};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use rxing::common::HybridBinarizer;
use rxing::{
    BinaryBitmap, DecodeHintValue, DecodeHints, Luma8LuminanceSource, MultiFormatReader, Reader,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;
use crate::seguridad::{self, ContextoSesion};

/// Puerto HTTPS LAN por defecto (Vía A: cámara en vivo).
pub const PUERTO_HTTPS_DEFECTO: u16 = 48731;
/// Puerto HTTP LAN por defecto (Vía B: captura nativa sin certificado + descarga de CA).
pub const PUERTO_HTTP_FALLBACK_DEFECTO: u16 = 48732;
/// Límite de tamaño de imagen para decodificar códigos QR/1D en servidor.
pub const MAX_DECODE_BYTES: usize = 6 * 1024 * 1024;
/// Límite de tamaño de foto opcional en modo `alta_catalogo`.
pub const MAX_FOTO_ALTA_BYTES: usize = 3 * 1024 * 1024;
/// Clave de persistencia de configuración HID en tabla `configuracion`.
const CLAVE_CONFIG_HID: &str = "escaner_hid_config";

/// Configuración persistida del lector de código de barras USB HID.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigEscanerHid {
    /// Prefijo configurado en la pistola (máximo 16 caracteres).
    pub prefijo: String,
    /// Sufijo configurado en la pistola (máximo 16 caracteres).
    pub sufijo: String,
    /// Terminador esperado (`"enter"`, `"tab"` o `"ambos"`).
    pub terminador: String,
    /// Tolerancia máxima entre teclas de ráfaga en milisegundos (`15..=250`).
    pub tolerancia_ms: u32,
    /// Si `true`, decodifica vía `ev.code` con mapa US→ASCII (útil en Windows `es-AR`).
    pub usar_mapa_us: bool,
    /// Activa feedback sonoro diferenciado en el navegador.
    pub sonido_habilitado: bool,
    /// Indica si el comercio ya ejecutó una prueba en el calibrador.
    pub calibrado: bool,
}

impl Default for ConfigEscanerHid {
    fn default() -> Self {
        Self {
            prefijo: String::new(),
            sufijo: String::new(),
            terminador: "enter".to_string(),
            tolerancia_ms: 65,
            usar_mapa_us: false,
            sonido_habilitado: true,
            calibrado: false,
        }
    }
}

/// Modo operativo del escáner móvil LAN.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModoEscanerMovil {
    /// Envía códigos leídos al punto de venta.
    PosVenta,
    /// Consulta nombre, SKU, precio y stock (nunca costo).
    ConsultaPrecio,
    /// Acumula borradores idempotentes de inventario sin tocar stock vivo.
    ConteoRapido,
    /// Envía código y foto opcional validada hacia Catálogo.
    AltaCatalogo,
}

impl ModoEscanerMovil {
    /// Representación estable snake_case para eventos y respuestas JSON.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PosVenta => "pos_venta",
            Self::ConsultaPrecio => "consulta_precio",
            Self::ConteoRapido => "conteo_rapido",
            Self::AltaCatalogo => "alta_catalogo",
        }
    }
}

/// Interfaz de red LAN privada detectada en el equipo.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InterfazLan {
    /// Nombre legible del adaptador (ej. `Wi-Fi`, `Ethernet`).
    pub nombre: String,
    /// Dirección IPv4 privada RFC1918.
    pub ip: String,
}

/// Estado visible de un celular vinculado al servidor de escáner.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DispositivoEscaner {
    /// ID público único del dispositivo.
    pub id: String,
    /// Nombre elegido desde el celular.
    pub nombre: String,
    /// Dirección IP del dispositivo.
    pub ip: String,
    /// `"pendiente"` o `"aprobado"`.
    pub estado: String,
    /// Código visual de verificación SAS de 4 dígitos.
    pub codigo_sas: String,
    /// `true` si tuvo actividad reciente (< 30 s).
    pub conectado: bool,
    /// Total de lecturas enviadas en la sesión.
    pub lecturas: u64,
    /// Última actividad ISO local.
    pub ultima_actividad: String,
}

/// Modo de aplicación de borradores de conteo móvil sobre el stock vivo.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModoConteoMovil {
    /// Fija `productos.stock_milli` al total físico consolidado (permite `0`).
    Fijar,
    /// Suma el total contado consolidado al `productos.stock_milli` actual.
    Sumar,
}

impl ModoConteoMovil {
    /// Representación estable snake_case para respuestas y auditoría.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fijar => "fijar",
            Self::Sumar => "sumar",
        }
    }

    /// Parsea y valida el parámetro IPC `modo_conteo` (`"fijar"` | `"sumar"`).
    ///
    /// Si se omite (`None`), usa [`Self::Sumar`] como valor seguro por defecto
    /// para evitar sobrescribir stock accidentalmente.
    pub fn desde_parametro(valor: Option<&str>) -> Result<Self, ErrorMostrador> {
        match valor.map(str::trim) {
            None => Ok(Self::Sumar),
            Some("sumar") => Ok(Self::Sumar),
            Some("fijar") => Ok(Self::Fijar),
            Some(_) => Err(ErrorMostrador::Validacion(
                "Modo de conteo inválido. Usá 'sumar' o 'fijar'.".to_string(),
            )),
        }
    }
}

/// Borrador de conteo rápido capturado desde un celular.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConteoMovilItem {
    /// ID en tabla `conteos_moviles`.
    pub id: i64,
    /// Clave de idempotencia enviada por el celular.
    pub idempotency_key: String,
    /// Código escaneado.
    pub codigo: String,
    /// Producto vinculado (si existía al registrar).
    pub producto_id: Option<i64>,
    /// SKU vinculado (vacío si no encontró coincidencia).
    pub sku: String,
    /// Nombre del producto (vacío si no encontró coincidencia).
    pub nombre_producto: String,
    /// Cantidad en milésimas (admite `0` para conteo físico).
    pub cantidad_milli: i64,
    /// Nombre del dispositivo que envió el conteo.
    pub dispositivo_nombre: String,
    /// `"pendiente"`, `"aplicado"` o `"descartado"`.
    pub estado: String,
    /// Fecha de alta local.
    pub creado_en: String,
    /// Stock actual del producto activo vinculado (`None` si no hay vínculo activo).
    #[serde(default)]
    pub stock_actual_milli: Option<i64>,
    /// Indica si el producto vinculado controla stock.
    #[serde(default)]
    pub controla_stock: bool,
    /// Indica si el producto vinculado tiene lotes con saldo o series disponibles.
    #[serde(default)]
    pub tiene_lotes_o_series: bool,
}

/// Detalle de stock aplicado para un producto consolidado en `aplicar_conteo_movil`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResumenAplicacionProducto {
    /// ID del producto actualizado.
    pub producto_id: i64,
    /// SKU del producto.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Stock previo en milésimas al momento de aplicar.
    pub stock_anterior_milli: i64,
    /// Stock resultante en milésimas luego de aplicar.
    pub stock_nuevo_milli: i64,
    /// Diferencia exacta registrada en Kardex (`stock_nuevo - stock_anterior`).
    pub delta_milli: i64,
    /// Cantidad de filas `conteos_moviles` consolidadas para este producto.
    pub cantidad_filas: usize,
    /// `true` si el producto tiene lotes con stock o series disponibles (no modificados).
    pub tiene_lotes_o_series: bool,
}

/// Respuesta pública de consulta de precio para el celular (sin `costo_centavos` ni PII).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConsultaPrecioMovil {
    /// `true` si se encontró un producto activo para el código.
    pub encontrado: bool,
    /// SKU del producto.
    pub sku: String,
    /// Nombre legible.
    pub nombre: String,
    /// Variante si aplica.
    pub variante: String,
    /// Unidad de medida.
    pub unidad: String,
    /// Precio de venta vigente en centavos.
    pub precio_centavos: i64,
    /// Estado de stock sin exponer costos ni proveedores.
    pub stock_estado: String,
}

/// Resultado de aplicar borradores de conteo móvil al stock real.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultadoAplicarConteo {
    /// Cantidad de filas de borradores aplicadas con ajuste Kardex.
    pub aplicados: usize,
    /// Cantidad omitida por no coincidir con ningún producto activo.
    pub omitidos_sin_producto: usize,
    /// Cantidad omitida porque el producto tiene `controla_stock = 0`.
    #[serde(default)]
    pub omitidos_sin_control_stock: usize,
    /// Modo aplicado (`"fijar"` o `"sumar"`).
    #[serde(default)]
    pub modo_conteo: String,
    /// Resumen consolidado por producto actualizado.
    #[serde(default)]
    pub productos: Vec<ResumenAplicacionProducto>,
    /// Advertencias no bloqueantes (productos sin control de stock, lotes o series).
    #[serde(default)]
    pub advertencias: Vec<String>,
}

/// Estado completo del servidor de escáner móvil para el modal de escritorio.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EstadoServidorEscaner {
    /// `true` si los listeners LAN están activos.
    pub activo: bool,
    /// IP privada elegida.
    pub ip_lan: Option<String>,
    /// Interfaces privadas RFC1918 disponibles.
    pub interfaces_disponibles: Vec<InterfazLan>,
    /// Puerto HTTPS (Vía A).
    pub puerto_https: u16,
    /// Puerto HTTP fallback (Vía B).
    pub puerto_http_fallback: u16,
    /// URL de emparejamiento HTTPS con `#TOKEN` en fragmento.
    pub url_https: Option<String>,
    /// URL de emparejamiento HTTP fallback con `#TOKEN` en fragmento.
    pub url_http_fallback: Option<String>,
    /// URL de descarga `.crt` (Android).
    pub url_cert_crt: Option<String>,
    /// URL de descarga `.mobileconfig` (iOS/iPadOS).
    pub url_cert_ios: Option<String>,
    /// Huella SHA-256 de la CA local para verificación visual del certificado (A1).
    #[serde(default)]
    pub ca_huella_sha256: String,
    /// Geometría QR para Vía A.
    pub qr_https: Option<crate::arca::qr_matriz::QrGeometria>,
    /// Geometría QR para Vía B.
    pub qr_http_fallback: Option<crate::arca::qr_matriz::QrGeometria>,
    /// Modo operativo actual.
    pub modo: ModoEscanerMovil,
    /// Fecha/hora ISO de expiración automática del servidor.
    pub expira_en: Option<String>,
    /// Dispositivos pendientes y aprobados.
    pub dispositivos: Vec<DispositivoEscaner>,
    /// Cantidad de conteos móviles pendientes de revisión.
    pub conteos_pendientes: i64,
    /// Comando sugerido para habilitar el firewall en perfil `Private`.
    pub comando_firewall: String,
}

/// Payload del evento Tauri `"escaner-movil://lectura"`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventoLecturaEscanerMovil {
    /// Clave de idempotencia generada en el móvil.
    pub idempotency_key: String,
    /// Código leído.
    pub codigo: String,
    /// Modo activo al momento de la lectura.
    pub modo: ModoEscanerMovil,
    /// Cantidad en milésimas.
    pub cantidad_milli: i64,
    /// ID del dispositivo.
    pub dispositivo_id: String,
    /// Nombre legible del dispositivo.
    pub dispositivo_nombre: String,
    /// Data URL WebP validada (`<= 3 MB`) solo en modo `alta_catalogo`.
    pub imagen_base64: Option<String>,
    /// Fecha/hora de recepción en escritorio.
    pub recibido_en: String,
}

/// Payload del evento Tauri `"escaner-movil://por-vencer"` emitido 60 s antes del corte.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventoPorVencerEscanerMovil {
    /// Instante de vencimiento en ISO 8601 UTC.
    pub expira_en_utc: String,
    /// Segundos restantes hasta el apagado automático del servidor.
    pub segundos_restantes: i64,
    /// Modo operativo activo al momento del aviso.
    pub modo: ModoEscanerMovil,
    /// Nombre del comercio configurado en el perfil.
    pub nombre_comercio: String,
}

/// Payload del evento Tauri `"escaner-movil://expirado"`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventoExpiradoEscanerMovil {
    /// Motivo estable del corte (`ttl_expirado`, `sesion_cerrada`, `respaldo_restaurado`, `actualizacion`, `manual`).
    pub motivo: String,
    /// Mensaje legible en español (`es-AR`) explicando el motivo del corte.
    #[serde(default)]
    pub mensaje: String,
}

/// Devuelve `true` solo para direcciones IPv4 privadas RFC1918 (`10/8`, `172.16/12`, `192.168/16`).
#[must_use]
pub fn es_ip_privada_rfc1918(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168)
        }
        IpAddr::V6(_) => false,
    }
}

fn es_interfaz_virtual(nombre: &str) -> bool {
    let n = nombre.to_ascii_lowercase();
    n.contains("vethernet")
        || n.contains("virtualbox")
        || n.contains("vmware")
        || n.contains("docker")
        || n.contains("wsl")
        || n.contains("tailscale")
        || n.contains("zerotier")
        || n.contains("loopback")
        || n.contains("bluetooth")
}

/// Lista las interfaces IPv4 privadas RFC1918 disponibles, priorizando Wi-Fi / Ethernet físicas.
#[must_use]
pub fn listar_interfaces_privadas() -> Vec<InterfazLan> {
    let Ok(lista) = local_ip_address::list_afinet_netifas() else {
        return Vec::new();
    };
    let mut fisicas = Vec::new();
    let mut virtuales = Vec::new();
    let mut vistas = HashSet::new();
    for (nombre, ip) in lista {
        if !es_ip_privada_rfc1918(ip) {
            continue;
        }
        let ip_str = ip.to_string();
        if !vistas.insert(ip_str.clone()) {
            continue;
        }
        let entry = InterfazLan {
            nombre: nombre.clone(),
            ip: ip_str,
        };
        if es_interfaz_virtual(&nombre) {
            virtuales.push(entry);
        } else {
            fisicas.push(entry);
        }
    }
    fisicas.sort_by(|a, b| a.nombre.cmp(&b.nombre));
    virtuales.sort_by(|a, b| a.nombre.cmp(&b.nombre));
    fisicas.extend(virtuales);
    fisicas
}

/// Devuelve el comando de ayuda de Firewall de Windows acotado al perfil `Private`.
#[must_use]
pub fn comando_firewall_windows(puerto_https: u16, puerto_http: u16) -> String {
    format!(
        "netsh advfirewall firewall add rule name=\"Mostrador Escaner Movil LAN\" dir=in action=allow protocol=TCP localport={puerto_https},{puerto_http} profile=private"
    )
}

/// Compara dos tokens en tiempo constante usando SHA-256 de longitud fija (`subtle::ConstantTimeEq`).
#[must_use]
pub fn token_coincide_tiempo_constante(esperado: &str, recibido: &str) -> bool {
    if esperado.is_empty() || recibido.is_empty() {
        return false;
    }
    let h_esp = Sha256::digest(esperado.as_bytes());
    let h_rec = Sha256::digest(recibido.as_bytes());
    bool::from(h_esp.ct_eq(&h_rec))
}

/// Deriva un código visual SAS de 4 dígitos para confirmar emparejamiento PC ↔ celular.
#[must_use]
pub fn generar_codigo_sas(token_maestro: &str, dispositivo_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token_maestro.as_bytes());
    hasher.update(b":");
    hasher.update(dispositivo_id.as_bytes());
    let digest = hasher.finalize();
    let n = u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) % 10_000;
    format!("{n:04}")
}

/// Lee la configuración HID persistida en `configuracion` (o valores por defecto).
pub fn obtener_config_escaner_hid(conn: &Connection) -> Result<ConfigEscanerHid, ErrorMostrador> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT valor FROM configuracion WHERE clave = ?1",
            [CLAVE_CONFIG_HID],
            |r| r.get(0),
        )
        .optional()?;
    let Some(json) = raw else {
        return Ok(ConfigEscanerHid::default());
    };
    serde_json::from_str::<ConfigEscanerHid>(&json).map_err(|err| {
        eprintln!("Configuración HID corrupta en `configuracion`: {err}");
        ErrorMostrador::Serializacion(
            "La configuración del lector USB está dañada. Volvé a guardarla desde Escáner."
                .to_string(),
        )
    })
}

/// Valida y guarda la configuración del lector USB HID registrando auditoría.
pub fn guardar_config_escaner_hid(
    conn: &Connection,
    actor: &ContextoSesion,
    entrada: &ConfigEscanerHid,
) -> Result<ConfigEscanerHid, ErrorMostrador> {
    let terminador = match entrada.terminador.trim().to_ascii_lowercase().as_str() {
        "enter" => "enter".to_string(),
        "tab" => "tab".to_string(),
        "ambos" => "ambos".to_string(),
        _ => {
            return Err(ErrorMostrador::Validacion(
                "El terminador HID debe ser 'enter', 'tab' o 'ambos'.".to_string(),
            ));
        }
    };
    let prefijo: String = entrada.prefijo.chars().take(16).collect();
    let sufijo: String = entrada.sufijo.chars().take(16).collect();
    let cfg = ConfigEscanerHid {
        prefijo,
        sufijo,
        terminador,
        tolerancia_ms: entrada.tolerancia_ms.clamp(15, 250),
        usar_mapa_us: entrada.usar_mapa_us,
        sonido_habilitado: entrada.sonido_habilitado,
        calibrado: entrada.calibrado,
    };
    let json = serde_json::to_string(&cfg)?;
    conn.execute(
        "INSERT INTO configuracion (clave, valor, descripcion, actualizado_en)
         VALUES (?1, ?2, 'Configuración del lector USB HID', ?3)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en",
        params![CLAVE_CONFIG_HID, json, ahora_local_iso()],
    )?;
    seguridad::registrar_auditoria(
        conn,
        Some(actor),
        "escaner.config_hid",
        "configuracion",
        None,
        &format!(
            "HID actualizado (terminador={}, tolerancia={}ms, mapa_us={}, calibrado={})",
            cfg.terminador, cfg.tolerancia_ms, cfg.usar_mapa_us, cfg.calibrado
        ),
    )?;
    Ok(cfg)
}

fn detectar_formato_imagen(bytes: &[u8]) -> Result<ImageFormat, ErrorMostrador> {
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
        "Formato de imagen inválido. Usá JPEG, PNG o WebP.".to_string(),
    ))
}

fn decodificar_imagen_con_limites(
    bytes: &[u8],
    max_bytes: usize,
) -> Result<DynamicImage, ErrorMostrador> {
    if bytes.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "La imagen está vacía.".to_string(),
        ));
    }
    if bytes.len() > max_bytes {
        return Err(ErrorMostrador::Validacion(format!(
            "La imagen supera el límite máximo permitido ({} MB).",
            max_bytes / (1024 * 1024)
        )));
    }
    let formato = detectar_formato_imagen(bytes)?;
    let mut reader = ImageReader::new(Cursor::new(bytes));
    reader.set_format(formato);
    let mut limites = Limits::default();
    limites.max_image_width = Some(8192);
    limites.max_image_height = Some(8192);
    limites.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limites);
    reader
        .decode()
        .map_err(|e| ErrorMostrador::Validacion(format!("No se pudo decodificar la imagen: {e}")))
}

fn intentar_leer_luma(luma: Vec<u8>, ancho: u32, alto: u32) -> Option<String> {
    let source = Luma8LuminanceSource::new(luma, ancho, alto).ok()?;
    let mut bitmap = BinaryBitmap::new(HybridBinarizer::new(source));
    let hints = DecodeHints::default().with(DecodeHintValue::TryHarder(true));
    let mut reader = MultiFormatReader::default();
    reader
        .decode_with_hints(&mut bitmap, &hints)
        .ok()
        .map(|r| r.getText().trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Decodifica códigos QR, DataMatrix, EAN-13, EAN-8, UPC-A y Code 128 desde bytes de imagen pure-Rust.
pub fn decodificar_codigo_desde_imagen(bytes: &[u8]) -> Result<Vec<String>, ErrorMostrador> {
    let img = decodificar_imagen_con_limites(bytes, MAX_DECODE_BYTES)?;
    let acotada = if img.width() > 1600 || img.height() > 1600 {
        img.resize(1600, 1600, image::imageops::FilterType::Triangle)
    } else {
        img
    };

    let mut codigos = Vec::new();
    let gris = acotada.to_luma8();
    if let Some(txt) = intentar_leer_luma(gris.clone().into_raw(), gris.width(), gris.height()) {
        codigos.push(txt);
    } else {
        // Reintentar rotada 90° para códigos 1D fotografiados en vertical desde el celular.
        let rot = acotada.rotate90().to_luma8();
        if let Some(txt) = intentar_leer_luma(rot.clone().into_raw(), rot.width(), rot.height()) {
            codigos.push(txt);
        }
    }
    Ok(codigos)
}

/// Valida y re-codifica una foto opcional de `alta_catalogo` a WebP sin EXIF/GPS (`<= 3 MB`).
pub fn validar_y_sanitizar_foto_alta(data_url_o_b64: &str) -> Result<String, ErrorMostrador> {
    let limpio = data_url_o_b64.trim();
    if limpio.is_empty() {
        return Err(ErrorMostrador::Validacion("Foto vacía.".to_string()));
    }
    let payload = if let Some((_, b64)) = limpio.split_once(";base64,") {
        b64.trim()
    } else {
        limpio
    };
    if payload.len() > (MAX_FOTO_ALTA_BYTES / 3) * 4 + 16 {
        return Err(ErrorMostrador::Validacion(
            "La foto del producto supera el límite de 3 MB.".to_string(),
        ));
    }
    let bytes = B64
        .decode(payload)
        .map_err(|_| ErrorMostrador::Validacion("Base64 de foto inválido.".to_string()))?;
    let img = decodificar_imagen_con_limites(&bytes, MAX_FOTO_ALTA_BYTES)?;
    let redim = if img.width() > 800 || img.height() > 800 {
        img.resize(800, 800, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let rgb = redim.to_rgb8();
    let mut out = Vec::new();
    let mut encoder = WebPEncoder::new(&mut out);
    let mut params = EncoderParams::default();
    params.use_lossy = true;
    params.lossy_quality = 78;
    encoder.set_params(params);
    encoder
        .encode(rgb.as_raw(), rgb.width(), rgb.height(), WebpColorType::Rgb8)
        .map_err(|e| ErrorMostrador::Validacion(format!("Error codificando WebP móvil: {e}")))?;
    Ok(format!("data:image/webp;base64,{}", B64.encode(out)))
}

#[path = "consultas.rs"]
mod consultas;
pub use consultas::*;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalogo::productos::{guardar_producto, GuardarProductoEntrada};
    use crate::db::BaseDatos;
    use crate::escaner::certificados::{
        emitir_material_tls_lan, generar_mobileconfig_ios, generar_o_cargar_ca,
    };
    use crate::escaner::servidor::LimitadorTasa;
    use std::net::Ipv4Addr;

    #[test]
    fn filtra_solo_ips_privadas_rfc1918() {
        assert!(es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            192, 168, 1, 50
        ))));
        assert!(es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            10, 0, 0, 5
        ))));
        assert!(es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            172, 16, 10, 2
        ))));
        assert!(es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            172, 31, 255, 1
        ))));
        assert!(!es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            172, 32, 0, 1
        ))));
        assert!(!es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        assert!(!es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            169, 254, 1, 1
        ))));
        assert!(!es_ip_privada_rfc1918(IpAddr::V4(Ipv4Addr::new(
            8, 8, 8, 8
        ))));
    }

    #[test]
    fn token_tiempo_constante_y_sas() {
        assert!(token_coincide_tiempo_constante(
            "tok_seguro_123",
            "tok_seguro_123"
        ));
        assert!(!token_coincide_tiempo_constante(
            "tok_seguro_123",
            "tok_seguro_124"
        ));
        assert!(!token_coincide_tiempo_constante("tok_seguro_123", "corto"));
        assert!(!token_coincide_tiempo_constante("", ""));

        let sas1 = generar_codigo_sas("maestro-abc", "dev-1");
        let sas2 = generar_codigo_sas("maestro-abc", "dev-1");
        let sas3 = generar_codigo_sas("maestro-abc", "dev-2");
        assert_eq!(sas1.len(), 4);
        assert!(sas1.chars().all(|c| c.is_ascii_digit()));
        assert_eq!(sas1, sas2);
        assert_ne!(sas1, sas3);
    }

    #[test]
    fn genera_ca_leaf_san_y_mobileconfig_escapado() -> Result<(), ErrorMostrador> {
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "mostrador_escaner_tls_{}_{nanos}",
            std::process::id()
        ));
        let ca = generar_o_cargar_ca(&dir, "Kiosco <A&B> \"Sur\"")?;
        assert!(!ca.ca_der.is_empty());
        let ca2 = generar_o_cargar_ca(&dir, "Otro")?;
        assert_eq!(ca.ca_der, ca2.ca_der);

        let mat = emitir_material_tls_lan(&ca, &[IpAddr::V4(Ipv4Addr::new(192, 168, 0, 10))])?;
        assert_eq!(mat.ca_der, ca.ca_der);

        let plist = generar_mobileconfig_ios(&ca.ca_der, "Kiosco <A&B> \"Sur\"");
        assert!(plist.contains("&lt;A&amp;B&gt;"));
        assert!(!plist.contains("<A&B>"));
        assert!(plist.contains("com.apple.security.root"));

        if dir.exists() {
            if let Err(err) = std::fs::remove_dir_all(&dir) {
                eprintln!("No se pudo limpiar tempdir tls test: {err}");
            }
        }
        Ok(())
    }

    #[test]
    fn decodifica_imagen_qr_real_pure_rust() -> Result<(), ErrorMostrador> {
        use image::{GrayImage, ImageFormat, Luma};
        use qrcode::QrCode;

        let payload = "7790895000997";
        let qr = QrCode::new(payload.as_bytes())
            .map_err(|e| ErrorMostrador::Validacion(format!("QR test: {e}")))?;
        let ancho_mod = qr.width();
        let escala = 8_usize;
        let margen = 4_usize;
        let dim = (ancho_mod + margen * 2) * escala;
        let dim_u32 = u32::try_from(dim)
            .map_err(|_| ErrorMostrador::Validacion("Dimensión inválida".to_string()))?;
        let mut img = GrayImage::from_pixel(dim_u32, dim_u32, Luma([255_u8]));
        for y in 0..ancho_mod {
            for x in 0..ancho_mod {
                if qr[(x, y)] == qrcode::Color::Dark {
                    for dy in 0..escala {
                        for dx in 0..escala {
                            let px = u32::try_from((x + margen) * escala + dx).unwrap_or(0);
                            let py = u32::try_from((y + margen) * escala + dy).unwrap_or(0);
                            img.put_pixel(px, py, Luma([0_u8]));
                        }
                    }
                }
            }
        }
        let mut png_bytes = Vec::new();
        DynamicImage::ImageLuma8(img)
            .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .map_err(|e| ErrorMostrador::Io(format!("PNG test: {e}")))?;

        let encontrados = decodificar_codigo_desde_imagen(&png_bytes)?;
        assert_eq!(encontrados, vec![payload.to_string()]);
        Ok(())
    }

    #[test]
    fn consulta_precio_sin_costo_y_conteo_rapido_idempotente() -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let actor = seguridad::resolver_sesion(conn, None)?;
            let prod = guardar_producto(
                conn,
                &actor,
                &GuardarProductoEntrada {
                    id: None,
                    sku: "AGUA-500".to_string(),
                    nombre: "Agua Mineral 500ml".to_string(),
                    variante: String::new(),
                    marca: "Villavicencio".to_string(),
                    ubicacion: String::new(),
                    categoria_id: Some(1),
                    proveedor_id: None,
                    unidad_id: None,
                    alicuota_iva_id: None,
                    costo_centavos: Some(45_000),
                    precio_centavos: 110_000,
                    stock_milli: 10_000,
                    stock_min_milli: 2_000,
                    stock_obj_milli: 0,
                    controla_stock: true,
                    es_pesable: false,
                    es_combo: false,
                    favorito: false,
                    activo: true,
                    codigos: Vec::new(),
                    variantes: Vec::new(),
                    lotes: Vec::new(),
                    combo_componentes: Vec::new(),
                },
            )?;

            let consulta = buscar_consulta_precio(conn, "AGUA-500")?;
            assert!(consulta.encontrado);
            assert_eq!(consulta.precio_centavos, 110_000);
            assert_eq!(consulta.stock_estado, "Disponible");
            let json_consulta = serde_json::to_string(&consulta)?;
            assert!(!json_consulta.contains("costo"));
            assert!(!json_consulta.contains("45000"));

            // Idempotencia: enviar dos veces la misma clave crea una sola fila y NO altera stock vivo.
            let c1 =
                registrar_conteo_movil_idempotente(conn, "KEY-1", "AGUA-500", 3_000, "Moto G")?;
            let c2 =
                registrar_conteo_movil_idempotente(conn, "KEY-1", "AGUA-500", 5_000, "Moto G")?;
            assert_eq!(c1.id, c2.id);
            assert_eq!(c2.cantidad_milli, 3_000);

            let stock_antes: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [prod.producto.id],
                |r| r.get(0),
            )?;
            assert_eq!(stock_antes, 10_000);

            // Conteo físico: fija el stock contado (3 unidades) en lugar de sumarlo.
            let res_apl = aplicar_conteo_movil(conn, &actor, &[c1.id], ModoConteoMovil::Fijar)?;
            assert_eq!(res_apl.aplicados, 1);
            let stock_despues: i64 = conn.query_row(
                "SELECT stock_milli FROM productos WHERE id = ?1",
                [prod.producto.id],
                |r| r.get(0),
            )?;
            assert_eq!(stock_despues, 3_000);
            let delta_kardex: i64 = conn.query_row(
                "SELECT delta_milli FROM movimientos_stock
                 WHERE producto_id = ?1 AND tipo = 'ajuste' ORDER BY id DESC LIMIT 1",
                [prod.producto.id],
                |r| r.get(0),
            )?;
            assert_eq!(delta_kardex, -7_000);
            Ok(())
        })
    }

    #[test]
    fn rate_limit_bloquea_exceso_de_intentos() {
        let mut lim = LimitadorTasa::nuevo();
        let ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));
        for _ in 0..3 {
            assert!(lim.permitir(ip, "auth", 3, 60));
        }
        assert!(!lim.permitir(ip, "auth", 3, 60));
        // Otra IP no queda afectada.
        let otra = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 21));
        assert!(lim.permitir(otra, "auth", 3, 60));
    }
}
