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
    limites.max_image_width = Some(4096);
    limites.max_image_height = Some(4096);
    limites.max_alloc = Some(64 * 1024 * 1024);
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

/// Resuelve el precio vigente de un producto aplicando la lista de precios predeterminada si existe.
fn resolver_precio_lista_predeterminada(
    conn: &Connection,
    producto_id: i64,
    precio_base: i64,
) -> Result<i64, ErrorMostrador> {
    let lista: Option<(i64, i64)> = conn
        .query_row(
            "SELECT id, ajuste_bps FROM listas_precios
             WHERE activa = 1 AND predeterminada = 1
             ORDER BY id ASC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((lista_id, ajuste_bps)) = lista else {
        return Ok(precio_base);
    };
    let especifico: Option<i64> = conn
        .query_row(
            "SELECT precio_centavos FROM producto_precios_lista
             WHERE producto_id = ?1 AND lista_id = ?2",
            params![producto_id, lista_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(p_esp) = especifico {
        return Ok(p_esp);
    }
    if ajuste_bps != 0 {
        let mag = u32::try_from(ajuste_bps.unsigned_abs()).unwrap_or(0);
        let delta = crate::core::dinero::aplicar_bps_half_up(precio_base, mag)?;
        return Ok(if ajuste_bps < 0 {
            precio_base.saturating_sub(delta).max(0)
        } else {
            precio_base.saturating_add(delta)
        });
    }
    Ok(precio_base)
}

fn construir_estado_stock_consulta(controla: i64, stock_milli: i64, stock_min: i64) -> String {
    if controla == 0 {
        "Sin control de stock".to_string()
    } else if stock_milli <= 0 {
        "Sin stock".to_string()
    } else if stock_min > 0 && stock_milli <= stock_min {
        "Stock bajo".to_string()
    } else {
        "Disponible".to_string()
    }
}

/// Busca un producto para el modo `consulta_precio` sin exponer jamás `costo_centavos` ni PII.
///
/// Resuelve SKU, códigos de barras, **variantes activas** (`sku_variante`), **etiquetas EAN-13 de
/// balanza** (peso e importe) y **lista de precios predeterminada** vigente (`N-P2-20`).
pub fn buscar_consulta_precio(
    conn: &Connection,
    codigo: &str,
) -> Result<ConsultaPrecioMovil, ErrorMostrador> {
    let limpio = codigo.trim();
    if limpio.is_empty() {
        return Ok(ConsultaPrecioMovil {
            encontrado: false,
            sku: String::new(),
            nombre: String::new(),
            variante: String::new(),
            unidad: String::new(),
            precio_centavos: 0,
            stock_estado: String::new(),
        });
    }

    // 1. Etiqueta EAN-13 de balanza (peso o importe).
    let cfg_bal = crate::catalogo::balanza::obtener_config_balanza(conn)?;
    if let Some(lec) = crate::catalogo::balanza::parsear_ean13_balanza(limpio, &cfg_bal) {
        type FilaBalanza = (i64, String, String, String, String, i64, i64, i64, i64);
        let prod_bal: Option<FilaBalanza> = conn
            .query_row(
                "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'kg'),
                        p.precio_centavos, p.stock_milli, p.stock_min_milli, p.controla_stock
                 FROM productos p
                 LEFT JOIN unidades_medida u ON u.id = p.unidad_id
                 WHERE p.activo = 1
                   AND (LOWER(p.sku) = LOWER(?1)
                        OR LOWER(p.sku) = LOWER(?2)
                        OR EXISTS (
                            SELECT 1 FROM producto_codigos_barras cb
                            WHERE cb.producto_id = p.id AND (cb.codigo = ?1 OR cb.codigo = ?2)
                        ))
                 LIMIT 1",
                params![&lec.codigo_plu, &lec.codigo_plu_raw],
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
                    ))
                },
            )
            .optional()?;
        if let Some((
            pid,
            sku,
            nombre,
            variante,
            unidad,
            precio_base,
            stock_milli,
            stock_min,
            ctrl,
        )) = prod_bal
        {
            let precio_vigente = resolver_precio_lista_predeterminada(conn, pid, precio_base)?;
            let precio_final = if let Some(imp) = lec.importe_centavos {
                imp
            } else if let Some(qty_milli) = lec.cantidad_milli {
                crate::core::dinero::calcular_total_linea(
                    crate::core::dinero::Centavos(precio_vigente),
                    crate::core::dinero::Milesimas(qty_milli),
                )?
                .0
            } else {
                precio_vigente
            };
            return Ok(ConsultaPrecioMovil {
                encontrado: true,
                sku,
                nombre,
                variante,
                unidad,
                precio_centavos: precio_final,
                stock_estado: construir_estado_stock_consulta(ctrl, stock_milli, stock_min),
            });
        }
    }

    // 2. Variante activa por `sku_variante`.
    type FilaVariante = (i64, String, String, String, String, i64, i64, i64, i64, i64);
    let var_row: Option<FilaVariante> = conn
        .query_row(
            "SELECT p.id, pv.sku_variante, p.nombre, pv.atributos_json, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, pv.precio_extra_centavos, pv.stock_milli, p.stock_min_milli, p.controla_stock
             FROM producto_variantes pv
             JOIN productos p ON p.id = pv.producto_id
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             WHERE p.activo = 1 AND pv.activa = 1
               AND LOWER(pv.sku_variante) = LOWER(?1)
             LIMIT 1",
            [limpio],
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
                ))
            },
        )
        .optional()?;
    if let Some((
        pid,
        sku_var,
        nombre,
        attrs_json,
        unidad,
        precio_base,
        extra,
        stock_v,
        stock_min,
        ctrl,
    )) = var_row
    {
        let precio_vigente = resolver_precio_lista_predeterminada(conn, pid, precio_base)?
            .saturating_add(extra)
            .max(0);
        let variante_txt =
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&attrs_json)
                .ok()
                .map(|m| {
                    m.into_iter()
                        .map(|(k, v)| match v.as_str() {
                            Some(s) => format!("{k}: {s}"),
                            None => format!("{k}: {v}"),
                        })
                        .collect::<Vec<_>>()
                        .join(" · ")
                })
                .unwrap_or_default();
        return Ok(ConsultaPrecioMovil {
            encontrado: true,
            sku: sku_var,
            nombre,
            variante: variante_txt,
            unidad,
            precio_centavos: precio_vigente,
            stock_estado: construir_estado_stock_consulta(ctrl, stock_v, stock_min),
        });
    }

    // 3. Producto estándar por SKU o código de barras.
    type FilaConsultaPrecio = (i64, String, String, String, String, i64, i64, i64, i64);
    let row: Option<FilaConsultaPrecio> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre, p.variante, COALESCE(u.codigo, 'u.'),
                    p.precio_centavos, p.stock_milli, p.stock_min_milli, p.controla_stock
             FROM productos p
             LEFT JOIN unidades_medida u ON u.id = p.unidad_id
             WHERE p.activo = 1
               AND (LOWER(p.sku) = LOWER(?1)
                    OR EXISTS (
                        SELECT 1 FROM producto_codigos_barras cb
                        WHERE cb.producto_id = p.id AND cb.codigo = ?1
                    ))
             LIMIT 1",
            [limpio],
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
                ))
            },
        )
        .optional()?;
    let Some((pid, sku, nombre, variante, unidad, precio_base, stock_milli, stock_min, controla)) =
        row
    else {
        return Ok(ConsultaPrecioMovil {
            encontrado: false,
            sku: String::new(),
            nombre: String::new(),
            variante: String::new(),
            unidad: String::new(),
            precio_centavos: 0,
            stock_estado: String::new(),
        });
    };
    let precio_centavos = resolver_precio_lista_predeterminada(conn, pid, precio_base)?;
    Ok(ConsultaPrecioMovil {
        encontrado: true,
        sku,
        nombre,
        variante,
        unidad,
        precio_centavos,
        stock_estado: construir_estado_stock_consulta(controla, stock_milli, stock_min),
    })
}

/// Registra un borrador de conteo rápido de forma idempotente sin modificar `productos.stock_milli`.
pub fn registrar_conteo_movil_idempotente(
    conn: &Connection,
    idempotency_key: &str,
    codigo: &str,
    cantidad_milli: i64,
    dispositivo_nombre: &str,
) -> Result<ConteoMovilItem, ErrorMostrador> {
    let key = idempotency_key.trim();
    if key.is_empty() || key.len() > 80 {
        return Err(ErrorMostrador::Validacion(
            "Clave de idempotencia inválida para conteo móvil.".to_string(),
        ));
    }
    let cod = codigo.trim();
    if cod.is_empty() || cod.len() > 120 {
        return Err(ErrorMostrador::Validacion(
            "Código inválido para conteo móvil.".to_string(),
        ));
    }
    if !(0..=100_000_000).contains(&cantidad_milli) {
        return Err(ErrorMostrador::Validacion(
            "La cantidad del conteo móvil debe estar entre 0 y 100.000 unidades.".to_string(),
        ));
    }
    let qty = cantidad_milli;
    let prod: Option<(i64, String, String)> = conn
        .query_row(
            "SELECT p.id, p.sku, p.nombre
             FROM productos p
             WHERE p.activo = 1
               AND (LOWER(p.sku) = LOWER(?1)
                    OR EXISTS (
                        SELECT 1 FROM producto_codigos_barras cb
                        WHERE cb.producto_id = p.id AND cb.codigo = ?1
                    ))
             LIMIT 1",
            [cod],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (producto_id, sku, nombre_producto) = match prod {
        Some((id, s, n)) => (Some(id), s, n),
        None => (None, String::new(), String::new()),
    };
    let disp: String = dispositivo_nombre.trim().chars().take(40).collect();
    let ahora = ahora_local_iso();

    conn.execute(
        "INSERT OR IGNORE INTO conteos_moviles
            (idempotency_key, codigo, producto_id, sku, nombre_producto, cantidad_milli,
             dispositivo_nombre, estado, creado_en, actualizado_en)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pendiente', ?8, ?8)",
        params![
            key,
            cod,
            producto_id,
            sku,
            nombre_producto,
            qty,
            disp,
            ahora
        ],
    )?;

    conn.query_row(
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         WHERE cm.idempotency_key = ?1",
        [key],
        |r| {
            Ok(ConteoMovilItem {
                id: r.get(0)?,
                idempotency_key: r.get(1)?,
                codigo: r.get(2)?,
                producto_id: r.get(3)?,
                sku: r.get(4)?,
                nombre_producto: r.get(5)?,
                cantidad_milli: r.get(6)?,
                dispositivo_nombre: r.get(7)?,
                estado: r.get(8)?,
                creado_en: r.get(9)?,
                stock_actual_milli: r.get(10)?,
                controla_stock: r.get::<_, i64>(11)? != 0,
                tiene_lotes_o_series: r.get::<_, i64>(12)? != 0,
            })
        },
    )
    .map_err(ErrorMostrador::from)
}

/// Cuenta cuántos borradores de conteo móvil siguen en estado `'pendiente'`.
pub fn contar_conteos_pendientes(conn: &Connection) -> Result<i64, ErrorMostrador> {
    conn.query_row(
        "SELECT COUNT(*) FROM conteos_moviles WHERE estado = 'pendiente'",
        [],
        |r| r.get(0),
    )
    .map_err(ErrorMostrador::from)
}

/// Tope por defecto de filas devueltas por `listar_conteos_moviles`.
pub const LIMITE_LISTADO_CONTEOS_MOVILES: i64 = 500;

/// Lista los borradores de conteo móvil (por defecto los pendientes), ordenados por `id DESC`.
///
/// Devuelve como máximo `LIMITE_LISTADO_CONTEOS_MOVILES` filas para acotar el payload IPC.
pub fn listar_conteos_moviles(
    conn: &Connection,
    solo_pendientes: bool,
) -> Result<Vec<ConteoMovilItem>, ErrorMostrador> {
    listar_conteos_moviles_paginado(conn, solo_pendientes, LIMITE_LISTADO_CONTEOS_MOVILES, 0)
}

/// Lista borradores de conteo móvil con paginación real (`limite`/`offset`), ordenados por `id DESC`.
///
/// `limite` se acota a `1..=500` y `offset` nunca es negativo.
pub fn listar_conteos_moviles_paginado(
    conn: &Connection,
    solo_pendientes: bool,
    limite: i64,
    offset: i64,
) -> Result<Vec<ConteoMovilItem>, ErrorMostrador> {
    let limite = limite.clamp(1, LIMITE_LISTADO_CONTEOS_MOVILES);
    let offset = offset.max(0);
    let sql = if solo_pendientes {
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         WHERE cm.estado = 'pendiente'
         ORDER BY cm.id DESC LIMIT ?1 OFFSET ?2"
    } else {
        "SELECT cm.id, cm.idempotency_key, cm.codigo, cm.producto_id, cm.sku, cm.nombre_producto,
                cm.cantidad_milli, cm.dispositivo_nombre, cm.estado, cm.creado_en,
                p.stock_milli, COALESCE(p.controla_stock, 0),
                CASE WHEN p.id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM producto_lotes pl WHERE pl.producto_id = p.id AND pl.cantidad_milli > 0)
                    OR EXISTS (SELECT 1 FROM producto_series ps WHERE ps.producto_id = p.id AND ps.estado = 'disponible')
                ) THEN 1 ELSE 0 END
         FROM conteos_moviles cm
         LEFT JOIN productos p ON p.id = cm.producto_id AND p.activo = 1
         ORDER BY cm.id DESC LIMIT ?1 OFFSET ?2"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![limite, offset], |r| {
        Ok(ConteoMovilItem {
            id: r.get(0)?,
            idempotency_key: r.get(1)?,
            codigo: r.get(2)?,
            producto_id: r.get(3)?,
            sku: r.get(4)?,
            nombre_producto: r.get(5)?,
            cantidad_milli: r.get(6)?,
            dispositivo_nombre: r.get(7)?,
            estado: r.get(8)?,
            creado_en: r.get(9)?,
            stock_actual_milli: r.get(10)?,
            controla_stock: r.get::<_, i64>(11)? != 0,
            tiene_lotes_o_series: r.get::<_, i64>(12)? != 0,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// Aplica borradores seleccionados al stock vivo en una transacción ACID (`BEGIN IMMEDIATE`)
/// con consolidación por `producto_id`, asiento Kardex exacto y auditoría.
///
/// Regla de consolidación por producto:
/// - Todas las filas pendientes seleccionadas del mismo `producto_id` suman sus `cantidad_milli`
///   (`total_contado_milli`, validando `>= 0` y sin desbordamiento).
/// - En [`ModoConteoMovil::Sumar`]: `stock_nuevo = stock_actual + total_contado_milli`.
/// - En [`ModoConteoMovil::Fijar`]: `stock_nuevo = total_contado_milli` (admite `0`).
/// - Si el producto tiene `controla_stock = 0`, no modifica stock ni inserta Kardex engañoso:
///   se informa en `omitidos_sin_control_stock` y `advertencias`, dejando la fila pendiente.
/// - No se modifican lotes ni series automáticamente; si existen, se agrega advertencia.
pub fn aplicar_conteo_movil(
    conn: &mut Connection,
    actor: &ContextoSesion,
    ids: &[i64],
    modo_conteo: ModoConteoMovil,
) -> Result<ResultadoAplicarConteo, ErrorMostrador> {
    if ids.is_empty() {
        return Ok(ResultadoAplicarConteo {
            aplicados: 0,
            omitidos_sin_producto: 0,
            omitidos_sin_control_stock: 0,
            modo_conteo: modo_conteo.as_str().to_string(),
            productos: Vec::new(),
            advertencias: Vec::new(),
        });
    }
    struct GrupoConteo {
        total_contado_milli: i64,
        filas: Vec<(i64, String)>,
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let ahora = ahora_local_iso();
    let mut vistos = HashSet::new();
    let mut grupos: std::collections::BTreeMap<i64, GrupoConteo> =
        std::collections::BTreeMap::new();
    let mut omitidos_sin_producto = 0_usize;
    let mut omitidos_sin_control_stock = 0_usize;
    let mut aplicados = 0_usize;
    let mut productos = Vec::new();
    let mut advertencias = Vec::new();

    for &id in ids {
        if !vistos.insert(id) {
            continue;
        }
        let fila: Option<(Option<i64>, i64, String, String)> = tx
            .query_row(
                "SELECT producto_id, cantidad_milli, codigo, dispositivo_nombre
                 FROM conteos_moviles WHERE id = ?1 AND estado = 'pendiente'",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((pid_opt, qty_milli, codigo, disp)) = fila else {
            continue;
        };
        if qty_milli < 0 {
            return Err(ErrorMostrador::Validacion(format!(
                "El borrador de conteo #{id} tiene una cantidad negativa inválida."
            )));
        }
        let pid = match pid_opt {
            Some(p) => Some(p),
            None => tx
                .query_row(
                    "SELECT p.id FROM productos p
                     WHERE p.activo = 1
                       AND (LOWER(p.sku) = LOWER(?1)
                            OR EXISTS (SELECT 1 FROM producto_codigos_barras cb WHERE cb.producto_id = p.id AND cb.codigo = ?1))
                     LIMIT 1",
                    [&codigo],
                    |r| r.get::<_, i64>(0),
                )
                .optional()?,
        };
        let Some(producto_id) = pid else {
            omitidos_sin_producto += 1;
            continue;
        };
        let grupo = grupos.entry(producto_id).or_insert_with(|| GrupoConteo {
            total_contado_milli: 0,
            filas: Vec::new(),
        });
        grupo.total_contado_milli = grupo
            .total_contado_milli
            .checked_add(qty_milli)
            .ok_or_else(|| {
                ErrorMostrador::Validacion(
                    "La suma consolidada de cantidades supera el límite permitido.".to_string(),
                )
            })?;
        grupo.filas.push((id, disp));
    }

    for (producto_id, grupo) in grupos {
        let prod_row: Option<(String, String, i64, i64)> = tx
            .query_row(
                "SELECT sku, nombre, stock_milli, controla_stock
                 FROM productos WHERE id = ?1 AND activo = 1",
                [producto_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((sku, nombre, stock_prev, controla_stock)) = prod_row else {
            omitidos_sin_producto += grupo.filas.len();
            continue;
        };
        if controla_stock == 0 {
            omitidos_sin_control_stock += grupo.filas.len();
            advertencias.push(format!(
                "Se omitió '{nombre}' ({sku}) porque no tiene control de stock habilitado."
            ));
            continue;
        }

        let lotes_activos: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_lotes WHERE producto_id = ?1 AND cantidad_milli > 0",
            [producto_id],
            |r| r.get(0),
        )?;
        let series_activas: i64 = tx.query_row(
            "SELECT COUNT(*) FROM producto_series WHERE producto_id = ?1 AND estado = 'disponible'",
            [producto_id],
            |r| r.get(0),
        )?;
        let tiene_lotes_o_series = lotes_activos > 0 || series_activas > 0;

        let (stock_anterior_milli, stock_nuevo_milli, delta_milli) = match modo_conteo {
            ModoConteoMovil::Sumar => {
                let nuevo: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = stock_milli + ?1, actualizado_en = ?2
                     WHERE id = ?3 AND activo = 1 AND controla_stock = 1
                     RETURNING stock_milli",
                    params![grupo.total_contado_milli, ahora, producto_id],
                    |r| r.get(0),
                )?;
                let delta = grupo.total_contado_milli;
                (nuevo.saturating_sub(delta), nuevo, delta)
            }
            ModoConteoMovil::Fijar => {
                let nuevo: i64 = tx.query_row(
                    "UPDATE productos
                     SET stock_milli = ?1, actualizado_en = ?2
                     WHERE id = ?3 AND activo = 1 AND controla_stock = 1
                     RETURNING stock_milli",
                    params![grupo.total_contado_milli, ahora, producto_id],
                    |r| r.get(0),
                )?;
                let delta = nuevo.saturating_sub(stock_prev);
                (stock_prev, nuevo, delta)
            }
        };

        let ref_id = grupo.filas.first().map(|(fid, _)| *fid).unwrap_or(0);
        let motivo = if grupo.filas.len() == 1 {
            let disp = grupo
                .filas
                .first()
                .map(|(_, d)| d.as_str())
                .unwrap_or("móvil");
            format!(
                "Conteo móvil #{ref_id} ({}, modo: {disp})",
                modo_conteo.as_str()
            )
        } else {
            format!(
                "Conteo móvil consolidado ({} lecturas, ref #{ref_id}, modo: {})",
                grupo.filas.len(),
                modo_conteo.as_str()
            )
        };

        tx.execute(
            "INSERT INTO movimientos_stock
                (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                 stock_resultante_milli, motivo, referencia_id, usuario_id)
             VALUES (?1, ?2, ?3, ?4, 'ajuste', ?5, ?6, ?7, ?8, ?9)",
            params![
                ahora,
                producto_id,
                sku,
                nombre,
                delta_milli,
                stock_nuevo_milli,
                motivo,
                ref_id,
                actor.usuario_id
            ],
        )?;

        for (fid, _) in &grupo.filas {
            tx.execute(
                "UPDATE conteos_moviles
                 SET estado = 'aplicado', producto_id = ?1, sku = ?2, nombre_producto = ?3, actualizado_en = ?4
                 WHERE id = ?5 AND estado = 'pendiente'",
                params![producto_id, sku, nombre, ahora, fid],
            )?;
            aplicados += 1;
        }

        if tiene_lotes_o_series {
            advertencias.push(format!(
                "'{nombre}' ({sku}) tiene lotes o series activos: se ajustó el stock total, revisá sus lotes/series manualmente."
            ));
        }

        productos.push(ResumenAplicacionProducto {
            producto_id,
            sku,
            nombre,
            stock_anterior_milli,
            stock_nuevo_milli,
            delta_milli,
            cantidad_filas: grupo.filas.len(),
            tiene_lotes_o_series,
        });
    }

    if aplicados > 0 {
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "escaner.aplicar_conteo",
            "conteos_moviles",
            None,
            &format!(
                "Aplicados {aplicados} conteos móviles en modo '{}' ({} producto(s), {omitidos_sin_producto} sin producto, {omitidos_sin_control_stock} sin control stock)",
                modo_conteo.as_str(),
                productos.len()
            ),
        )?;
    }
    tx.commit()?;
    Ok(ResultadoAplicarConteo {
        aplicados,
        omitidos_sin_producto,
        omitidos_sin_control_stock,
        modo_conteo: modo_conteo.as_str().to_string(),
        productos,
        advertencias,
    })
}

/// Descarta borradores pendientes de conteo móvil sin alterar el stock, en una única transacción.
pub fn descartar_conteo_movil(
    conn: &mut Connection,
    actor: &ContextoSesion,
    ids: &[i64],
) -> Result<usize, ErrorMostrador> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let ahora = ahora_local_iso();
    let mut descartados = 0_usize;
    for &id in ids {
        descartados += tx.execute(
            "UPDATE conteos_moviles SET estado = 'descartado', actualizado_en = ?1
             WHERE id = ?2 AND estado = 'pendiente'",
            params![ahora, id],
        )?;
    }
    if descartados > 0 {
        seguridad::registrar_auditoria(
            &tx,
            Some(actor),
            "escaner.descartar_conteo",
            "conteos_moviles",
            None,
            &format!("Descartados {descartados} borradores de conteo móvil"),
        )?;
    }
    tx.commit()?;
    Ok(descartados)
}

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
