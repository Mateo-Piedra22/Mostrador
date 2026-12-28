//! Motor ESC/POS con codificación CP850/PC858 para tickets de 58mm y 80mm.

use std::io::Write;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

/// Configuración persistente de la impresora térmica.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigImpresora {
    /// Tipo de salida: `"navegador"`, `"tcp"` o `"spooler"`.
    pub tipo_conexion: String,
    /// Ancho del papel en milímetros: `58` (32 cols) o `80` (48 cols).
    pub ancho_mm: i64,
    /// Dirección IP o hostname cuando `tipo_conexion == "tcp"`.
    pub host_tcp: String,
    /// Puerto TCP RAW (estándar `9100`).
    pub puerto_tcp: u16,
    /// Nombre exacto de la impresora en el Print Spooler de Windows.
    pub nombre_spooler: String,
    /// Envía pulso `ESC p` al cajón monedero si la venta incluye efectivo.
    pub abrir_cajon_efectivo: bool,
    /// Envía comando de corte `GS V 66 0` al finalizar el ticket.
    pub cortar_papel: bool,
    /// Cantidad de copias por comprobante (`1..=5`).
    pub copias: i64,
}

impl Default for ConfigImpresora {
    fn default() -> Self {
        Self {
            tipo_conexion: "navegador".to_string(),
            ancho_mm: 80,
            host_tcp: String::new(),
            puerto_tcp: 9100,
            nombre_spooler: String::new(),
            abrir_cajon_efectivo: false,
            cortar_papel: true,
            copias: 1,
        }
    }
}

/// Renglón de un ticket térmico ESC/POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LineaTicket {
    /// Descripción del producto.
    pub nombre: String,
    /// Cantidad formateada (ej. `"2 u."`, `"1,250 kg"`).
    pub cantidad_texto: String,
    /// Subtotal formateado en pesos ARS (ej. `"$ 4.500,00"`).
    pub total_texto: String,
}

/// Datos necesarios para renderizar un ticket ESC/POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatosTicket {
    /// Nombre comercial del encabezado.
    pub comercio: String,
    /// Subtítulo o leyenda fiscal.
    pub subtitulo: String,
    /// Número o identificador del ticket.
    pub numero: String,
    /// Fecha/hora formateada.
    pub fecha: String,
    /// Cliente o `"Consumidor final"`.
    pub cliente: String,
    /// Renglones del comprobante.
    pub items: Vec<LineaTicket>,
    /// Total final formateado.
    pub total_texto: String,
    /// Detalle de medios de pago (`(etiqueta, monto)`).
    pub pagos: Vec<(String, String)>,
    /// Vuelto formateado (opcional).
    pub vuelto_texto: Option<String>,
    /// Texto opcional para QR nativo ESC/POS (ej. URL ARCA).
    pub qr_contenido: Option<String>,
    /// Mensaje de pie de ticket.
    pub pie: String,
}

/// Convierte un texto UTF-8 a bytes PC858/CP850 soportando acentos y eñe rioplatenses.
#[must_use]
pub fn texto_a_pc858(texto: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(texto.len());
    for ch in texto.chars() {
        let b = match ch {
            '\n' | '\r' | ' '..='~' => ch as u8,
            'á' => 0xA0,
            'í' => 0xA1,
            'ó' => 0xA2,
            'ú' => 0xA3,
            'ñ' => 0xA4,
            'Ñ' => 0xA5,
            'Á' => 0xB5,
            'É' => 0x90,
            'Í' => 0xD6,
            'Ó' => 0xE0,
            'Ú' => 0xE9,
            'é' => 0x82,
            'ü' => 0x81,
            'Ü' => 0x9A,
            '¿' => 0xA8,
            '¡' => 0xAD,
            '°' => 0xF8,
            '€' => 0xD5,
            '—' | '–' => b'-',
            '×' => b'x',
            _ => b'?',
        };
        out.push(b);
    }
    out
}

/// Calcula la cantidad de columnas según el ancho de papel.
#[must_use]
pub fn columnas_por_ancho(ancho_mm: i64) -> usize {
    if ancho_mm <= 58 {
        32
    } else {
        48
    }
}

fn linea_dos_columnas(izq: &str, der: &str, cols: usize) -> String {
    let li = izq.chars().count();
    let ld = der.chars().count();
    if li + ld < cols {
        let espacios = cols - li - ld;
        format!("{izq}{}{der}", " ".repeat(espacios))
    } else {
        let disp = cols.saturating_sub(ld + 1);
        let recorte: String = izq.chars().take(disp).collect();
        format!("{recorte} {der}")
    }
}

/// Genera los bytes del comando QR nativo ESC/POS (`GS ( k`).
#[must_use]
pub fn comando_qr_escpos(contenido: &str) -> Vec<u8> {
    let datos = contenido.as_bytes();
    let len = datos.len() + 3;
    let p_l = u8::try_from(len & 0xFF).unwrap_or(0);
    let p_h = u8::try_from((len >> 8) & 0xFF).unwrap_or(0);
    let mut out = Vec::with_capacity(datos.len() + 32);
    // Modelo 2
    out.extend_from_slice(&[0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]);
    // Tamaño de módulo 5
    out.extend_from_slice(&[0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, 0x05]);
    // Corrección de error M
    out.extend_from_slice(&[0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x31]);
    // Almacenar datos
    out.extend_from_slice(&[0x1D, 0x28, 0x6B, p_l, p_h, 0x31, 0x50, 0x30]);
    out.extend_from_slice(datos);
    // Imprimir QR
    out.extend_from_slice(&[0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30]);
    out
}

/// Genera el comando ESC/POS estándar para abrir el cajón de dinero (`ESC p 0 25 250`).
#[must_use]
pub fn comando_abrir_cajon() -> Vec<u8> {
    vec![0x1B, 0x70, 0x00, 25, 250]
}

/// Genera el flujo completo de bytes ESC/POS para un ticket de venta o prueba.
#[must_use]
pub fn generar_bytes_ticket(datos: &DatosTicket, cfg: &ConfigImpresora) -> Vec<u8> {
    let cols = columnas_por_ancho(cfg.ancho_mm);
    let sep = "-".repeat(cols);
    let mut bytes = Vec::with_capacity(512);

    // Inicializar y seleccionar tabla PC858 (código 19)
    bytes.extend_from_slice(&[0x1B, 0x40, 0x1B, 0x74, 19]);
    // Centrar encabezado en negrita
    bytes.extend_from_slice(&[0x1B, 0x61, 0x01, 0x1B, 0x45, 0x01]);
    bytes.extend_from_slice(&texto_a_pc858(&format!("{}\n", datos.comercio)));
    bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);
    if !datos.subtitulo.trim().is_empty() {
        bytes.extend_from_slice(&texto_a_pc858(&format!("{}\n", datos.subtitulo)));
    }
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);
    bytes.extend_from_slice(&texto_a_pc858(&format!("{sep}\n")));
    bytes.extend_from_slice(&texto_a_pc858(&format!(
        "{}\n",
        linea_dos_columnas(&format!("Ticket {}", datos.numero), &datos.fecha, cols)
    )));
    bytes.extend_from_slice(&texto_a_pc858(&format!("Cliente: {}\n", datos.cliente)));
    bytes.extend_from_slice(&texto_a_pc858(&format!("{sep}\n")));

    for it in &datos.items {
        bytes.extend_from_slice(&texto_a_pc858(&format!("{}\n", it.nombre)));
        bytes.extend_from_slice(&texto_a_pc858(&format!(
            "{}\n",
            linea_dos_columnas(&format!("  {}", it.cantidad_texto), &it.total_texto, cols)
        )));
    }

    bytes.extend_from_slice(&texto_a_pc858(&format!("{sep}\n")));
    bytes.extend_from_slice(&[0x1B, 0x45, 0x01]);
    bytes.extend_from_slice(&texto_a_pc858(&format!(
        "{}\n",
        linea_dos_columnas("TOTAL", &datos.total_texto, cols)
    )));
    bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);

    for (medio, monto) in &datos.pagos {
        bytes.extend_from_slice(&texto_a_pc858(&format!(
            "{}\n",
            linea_dos_columnas(medio, monto, cols)
        )));
    }
    if let Some(ref vuelto) = datos.vuelto_texto {
        bytes.extend_from_slice(&texto_a_pc858(&format!(
            "{}\n",
            linea_dos_columnas("Vuelto", vuelto, cols)
        )));
    }

    if let Some(ref qr) = datos.qr_contenido {
        if !qr.trim().is_empty() {
            bytes.extend_from_slice(&[0x1B, 0x61, 0x01]);
            bytes.extend_from_slice(&texto_a_pc858("\n"));
            bytes.extend_from_slice(&comando_qr_escpos(qr.trim()));
            bytes.extend_from_slice(&texto_a_pc858("\n"));
            bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);
        }
    }

    bytes.extend_from_slice(&[0x1B, 0x61, 0x01]);
    bytes.extend_from_slice(&texto_a_pc858(&format!("\n{}\n\n\n", datos.pie)));
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);

    if cfg.abrir_cajon_efectivo {
        bytes.extend_from_slice(&comando_abrir_cajon());
    }
    if cfg.cortar_papel {
        bytes.extend_from_slice(&[0x1D, 0x56, 66, 0]);
    }
    bytes
}

/// Envía bytes RAW ESC/POS a una impresora de red (TCP puerto 9100 por defecto) con timeout de 3 s.
pub fn enviar_tcp_9100(host: &str, puerto: u16, bytes: &[u8]) -> Result<(), ErrorMostrador> {
    let host_l = host.trim();
    if host_l.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Indicá la IP o hostname de la impresora TCP.".to_string(),
        ));
    }
    let addrs: Vec<SocketAddr> = format!("{host_l}:{puerto}")
        .to_socket_addrs()
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo resolver {host_l}:{puerto}: {e}")))?
        .collect();
    let Some(addr) = addrs.first() else {
        return Err(ErrorMostrador::Validacion(format!(
            "No se encontró dirección para {host_l}:{puerto}."
        )));
    };
    let mut stream = TcpStream::connect_timeout(addr, Duration::from_secs(3)).map_err(|e| {
        ErrorMostrador::Io(format!("No se pudo conectar a la impresora {addr}: {e}"))
    })?;
    stream
        .write_all(bytes)
        .map_err(|e| ErrorMostrador::Io(format!("Error enviando datos ESC/POS a {addr}: {e}")))?;
    stream.flush().map_err(|e| {
        ErrorMostrador::Io(format!("Error vaciando buffer de impresora {addr}: {e}"))
    })?;
    Ok(())
}

/// Envía bytes RAW al Print Spooler de Windows mediante archivo temporal `.bin` (sin `unsafe`).
pub fn enviar_spooler_windows(nombre_impresora: &str, bytes: &[u8]) -> Result<(), ErrorMostrador> {
    let nombre = nombre_impresora.trim();
    if nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Indicá el nombre exacto de la impresora en Windows.".to_string(),
        ));
    }
    let ruta_tmp =
        std::env::temp_dir().join(format!("mostrador_escpos_{}.bin", std::process::id()));
    std::fs::write(&ruta_tmp, bytes)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo escribir archivo temporal: {e}")))?;

    #[cfg(target_os = "windows")]
    let res = {
        let ruta_str = ruta_tmp.to_string_lossy().replace('\'', "''");
        let nombre_esc = nombre.replace('\'', "''");
        let script = format!(
            "Copy-Item -LiteralPath '{ruta_str}' -Destination ('\\\\localhost\\' + '{nombre_esc}') -Force"
        );
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .status()
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo invocar Print Spooler: {e}")))?;
        if status.success() {
            Ok(())
        } else {
            Err(ErrorMostrador::Io(
                "El spooler de Windows no pudo imprimir. Verificá que la impresora esté compartida/activa."
                    .to_string(),
            ))
        }
    };

    #[cfg(not(target_os = "windows"))]
    let res = Err(ErrorMostrador::Validacion(
        "El envío por Windows Print Spooler solo está disponible en Windows.".to_string(),
    ));

    if let Err(err) = std::fs::remove_file(&ruta_tmp) {
        eprintln!("No se pudo eliminar archivo temporal ESC/POS: {err}");
    }
    res
}

type FilaConfigImpresora = (String, i64, String, i64, String, i64, i64, i64);

/// Obtiene la configuración actual de impresora desde SQLite.
pub fn obtener_config_impresora(conn: &Connection) -> Result<ConfigImpresora, ErrorMostrador> {
    let row: Option<FilaConfigImpresora> = conn
        .query_row(
            "SELECT tipo_conexion, ancho_mm, host_tcp, puerto_tcp, nombre_spooler,
                    abrir_cajon_efectivo, cortar_papel, copias
             FROM impresora_config WHERE id = 1",
            [],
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
                ))
            },
        )
        .optional()?;

    Ok(match row {
        Some((tipo, ancho, host, puerto, spooler, cajon, cortar, copias)) => ConfigImpresora {
            tipo_conexion: tipo,
            ancho_mm: ancho,
            host_tcp: host,
            puerto_tcp: u16::try_from(puerto).unwrap_or(9100),
            nombre_spooler: spooler,
            abrir_cajon_efectivo: cajon != 0,
            cortar_papel: cortar != 0,
            copias,
        },
        None => ConfigImpresora::default(),
    })
}

/// Guarda y valida la configuración de impresora térmica.
pub fn guardar_config_impresora(
    conn: &Connection,
    cfg: &ConfigImpresora,
) -> Result<ConfigImpresora, ErrorMostrador> {
    if !matches!(cfg.tipo_conexion.as_str(), "navegador" | "tcp" | "spooler") {
        return Err(ErrorMostrador::Validacion(
            "El tipo de conexión debe ser 'navegador', 'tcp' o 'spooler'.".to_string(),
        ));
    }
    let ancho = if cfg.ancho_mm <= 58 { 58 } else { 80 };
    let copias = cfg.copias.clamp(1, 5);
    conn.execute(
        "INSERT INTO impresora_config
            (id, tipo_conexion, ancho_mm, host_tcp, puerto_tcp, nombre_spooler,
             abrir_cajon_efectivo, cortar_papel, copias, actualizado_en)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
            tipo_conexion = excluded.tipo_conexion,
            ancho_mm = excluded.ancho_mm,
            host_tcp = excluded.host_tcp,
            puerto_tcp = excluded.puerto_tcp,
            nombre_spooler = excluded.nombre_spooler,
            abrir_cajon_efectivo = excluded.abrir_cajon_efectivo,
            cortar_papel = excluded.cortar_papel,
            copias = excluded.copias,
            actualizado_en = excluded.actualizado_en",
        params![
            cfg.tipo_conexion,
            ancho,
            cfg.host_tcp.trim(),
            i64::from(cfg.puerto_tcp),
            cfg.nombre_spooler.trim(),
            i64::from(cfg.abrir_cajon_efectivo),
            i64::from(cfg.cortar_papel),
            copias,
            ahora_local_iso(),
        ],
    )?;
    obtener_config_impresora(conn)
}
