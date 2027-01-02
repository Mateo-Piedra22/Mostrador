//! Motor ESC/POS con codepage configurable, enumeración real de impresoras y spooler RAW Windows Unicode.
//!
//! Nota de ingeniería sobre dependencias Windows (`BE-14`):
//! - `printers 2.3.0` fue descartado tras inspeccionar su fuente: `dealloc_s` libera `size_of::<T>()` en lugar de
//!   `bytes_needed` (UB de tamaño en heap), `get_is_default` compara solo el primer `wchar_t` y filtra memoria.
//! - `raw-printer 0.1.6` fue descartado porque usa `OpenPrinterA` (ANSI, falla con acentos) y no enumera impresoras.
//! - Por lo tanto, manteniendo `unsafe_code = "forbid"` en `Cargo.toml`, usamos un helper PowerShell oculto
//!   (`CREATE_NO_WINDOW = 0x08000000`) que invoca `winspool.drv` Unicode (`OpenPrinterW`/`StartDocPrinterW` `"RAW"`)
//!   en tiempo de ejecución, pasando **nombre de impresora y ruta temporal exclusivamente por variables de entorno**
//!   (cero interpolación / cero inyección de comandos) y archivo temporal aleatorio CSPRNG.

use std::io::Write;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::core::fecha::ahora_local_iso;
use crate::error::ErrorMostrador;

fn codepage_defecto() -> i64 {
    19
}

/// Información de una impresora instalada en el sistema operativo.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InfoImpresora {
    /// Nombre exacto en el spooler del sistema.
    pub nombre: String,
    /// Puerto asignado (ej. `USB001`, `LPT1:`, `WSD-...`).
    pub puerto: String,
    /// Controlador instalado.
    pub driver: String,
    /// Indica si es la impresora predeterminada del sistema.
    pub predeterminada: bool,
    /// Indica si está compartida en red.
    pub compartida: bool,
    /// Estado legible (`lista`, `pausada`, `sin_conexion`, `error`, `ocupada`).
    pub estado: String,
}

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
    /// Codepage ESC/POS (`19` = PC858 con `€`/acentos, `2` = CP850, `0` = PC437).
    #[serde(default = "codepage_defecto")]
    pub codepage_escpos: i64,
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
            codepage_escpos: 19,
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
    /// Subtotal formateado en pesos ARS (vacío en ticket de cambio).
    pub total_texto: String,
}

/// Datos necesarios para renderizar un ticket ESC/POS.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatosTicket {
    /// Nombre comercial del encabezado.
    pub comercio: String,
    /// Subtítulo o leyenda fiscal/emisor.
    pub subtitulo: String,
    /// Número o identificador del ticket.
    pub numero: String,
    /// Fecha/hora formateada.
    pub fecha: String,
    /// Cliente o `"Consumidor final"`.
    pub cliente: String,
    /// Renglones del comprobante.
    pub items: Vec<LineaTicket>,
    /// Total final formateado (vacío en ticket de cambio sin precios).
    pub total_texto: String,
    /// Detalle de medios de pago (`(etiqueta, monto)`).
    pub pagos: Vec<(String, String)>,
    /// Vuelto formateado (opcional).
    pub vuelto_texto: Option<String>,
    /// Texto opcional para QR nativo ESC/POS (solo con CAE real de ARCA).
    pub qr_contenido: Option<String>,
    /// Mensaje de pie de ticket.
    pub pie: String,
}

/// Convierte un texto UTF-8 a bytes según el `codepage_escpos` configurado.
///
/// Soporta PC858 (`19`, con `€` y acentos `es-AR`), CP850 (`2`), PC437 (`0`),
/// WPC1252 (`16`) y transliteración ASCII segura para codepages desconocidos.
#[must_use]
pub fn texto_a_codepage(texto: &str, codepage_escpos: i64) -> Vec<u8> {
    match codepage_escpos {
        19 => texto_a_pc858(texto),
        2 => {
            // CP850 coincide con PC858 salvo en 0xD5 ('€' en PC858 es 'ı' en CP850).
            let mut out = Vec::with_capacity(texto.len());
            for ch in texto.chars() {
                if ch == '€' {
                    out.push(b'?');
                } else {
                    out.extend_from_slice(&texto_a_pc858_char(ch));
                }
            }
            out
        }
        0 => {
            // PC437 no posee Á, Í, Ó, Ú ni € en las posiciones latinas extendidas de CP850/PC858.
            let mut out = Vec::with_capacity(texto.len());
            for ch in texto.chars() {
                let b = match ch {
                    'Á' => b'A',
                    'Í' => b'I',
                    'Ó' => b'O',
                    'Ú' => b'U',
                    '€' => b'?',
                    otro => texto_a_pc858_char(otro)[0],
                };
                out.push(b);
            }
            out
        }
        16 => {
            let mut out = Vec::with_capacity(texto.len());
            for ch in texto.chars() {
                let b = match ch {
                    '\n' | '\r' | ' '..='~' => ch as u8,
                    'á' => 0xE1,
                    'é' => 0xE9,
                    'í' => 0xED,
                    'ó' => 0xF3,
                    'ú' => 0xFA,
                    'ñ' => 0xF1,
                    'Ñ' => 0xD1,
                    'Á' => 0xC1,
                    'É' => 0xC9,
                    'Í' => 0xCD,
                    'Ó' => 0xD3,
                    'Ú' => 0xDA,
                    'ü' => 0xFC,
                    'Ü' => 0xDC,
                    '¿' => 0xBF,
                    '¡' => 0xA1,
                    '°' => 0xB0,
                    '€' => 0x80,
                    '—' | '–' => b'-',
                    '×' => b'x',
                    _ => b'?',
                };
                out.push(b);
            }
            out
        }
        _ => {
            let mut out = Vec::with_capacity(texto.len());
            for ch in texto.chars() {
                let b = match ch {
                    '\n' | '\r' | ' '..='~' => ch as u8,
                    'á' => b'a',
                    'é' => b'e',
                    'í' => b'i',
                    'ó' => b'o',
                    'ú' | 'ü' => b'u',
                    'ñ' => b'n',
                    'Á' => b'A',
                    'É' => b'E',
                    'Í' => b'I',
                    'Ó' => b'O',
                    'Ú' | 'Ü' => b'U',
                    'Ñ' => b'N',
                    '—' | '–' => b'-',
                    '×' => b'x',
                    '¿' | '¡' => b' ',
                    _ => b'?',
                };
                out.push(b);
            }
            out
        }
    }
}

fn texto_a_pc858_char(ch: char) -> [u8; 1] {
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
    [b]
}

/// Convierte un texto UTF-8 a bytes PC858/CP850 soportando acentos y eñe rioplatenses.
#[must_use]
pub fn texto_a_pc858(texto: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(texto.len());
    for ch in texto.chars() {
        out.extend_from_slice(&texto_a_pc858_char(ch));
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
    if der.is_empty() {
        return izq.chars().take(cols).collect();
    }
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

/// Genera los bytes del comando QR nativo ESC/POS (`GS ( k`), validando longitud máxima (`<= 65532` bytes de datos).
pub fn comando_qr_escpos(contenido: &str) -> Result<Vec<u8>, ErrorMostrador> {
    let datos = contenido.as_bytes();
    let len = datos.len().checked_add(3).ok_or_else(|| {
        ErrorMostrador::Validacion("El contenido del QR supera el límite soportado.".to_string())
    })?;
    if len > 65_535 {
        return Err(ErrorMostrador::Validacion(
            "El contenido del QR ESC/POS supera los 65535 bytes permitidos.".to_string(),
        ));
    }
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
    Ok(out)
}

/// Genera el comando ESC/POS estándar para abrir el cajón de dinero (`ESC p 0 25 250`).
#[must_use]
pub fn comando_abrir_cajon() -> Vec<u8> {
    vec![0x1B, 0x70, 0x00, 25, 250]
}

/// Genera el flujo completo de bytes ESC/POS para un ticket de venta, cambio, Reporte Z o prueba.
#[must_use]
pub fn generar_bytes_ticket(datos: &DatosTicket, cfg: &ConfigImpresora) -> Vec<u8> {
    let cols = columnas_por_ancho(cfg.ancho_mm);
    let sep = "-".repeat(cols);
    let cp = u8::try_from(cfg.codepage_escpos.clamp(0, 255)).unwrap_or(19);
    let mut bytes = Vec::with_capacity(512);

    // Inicializar y seleccionar tabla configurada (PC858 = 19 por defecto)
    let codificar = |txt: &str| texto_a_codepage(txt, cfg.codepage_escpos);
    bytes.extend_from_slice(&[0x1B, 0x40, 0x1B, 0x74, cp]);
    // Centrar encabezado en negrita
    bytes.extend_from_slice(&[0x1B, 0x61, 0x01, 0x1B, 0x45, 0x01]);
    bytes.extend_from_slice(&codificar(&format!("{}\n", datos.comercio)));
    bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);
    if !datos.subtitulo.trim().is_empty() {
        bytes.extend_from_slice(&codificar(&format!("{}\n", datos.subtitulo)));
    }
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);
    bytes.extend_from_slice(&codificar(&format!("{sep}\n")));
    bytes.extend_from_slice(&codificar(&format!(
        "{}\n",
        linea_dos_columnas(&datos.numero, &datos.fecha, cols)
    )));
    if !datos.cliente.trim().is_empty() {
        bytes.extend_from_slice(&codificar(&format!("Cliente: {}\n", datos.cliente)));
    }
    bytes.extend_from_slice(&codificar(&format!("{sep}\n")));

    for it in &datos.items {
        bytes.extend_from_slice(&codificar(&format!("{}\n", it.nombre)));
        if !it.cantidad_texto.is_empty() || !it.total_texto.is_empty() {
            bytes.extend_from_slice(&codificar(&format!(
                "{}\n",
                linea_dos_columnas(&format!("  {}", it.cantidad_texto), &it.total_texto, cols)
            )));
        }
    }

    if !datos.total_texto.is_empty() {
        bytes.extend_from_slice(&codificar(&format!("{sep}\n")));
        bytes.extend_from_slice(&[0x1B, 0x45, 0x01]);
        bytes.extend_from_slice(&codificar(&format!(
            "{}\n",
            linea_dos_columnas("TOTAL", &datos.total_texto, cols)
        )));
        bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);
    }

    for (medio, monto) in &datos.pagos {
        bytes.extend_from_slice(&codificar(&format!(
            "{}\n",
            linea_dos_columnas(medio, monto, cols)
        )));
    }
    if let Some(ref vuelto) = datos.vuelto_texto {
        bytes.extend_from_slice(&codificar(&format!(
            "{}\n",
            linea_dos_columnas("Vuelto", vuelto, cols)
        )));
    }

    if let Some(ref qr) = datos.qr_contenido {
        let limpio = qr.trim();
        if !limpio.is_empty() {
            if let Ok(qr_bytes) = comando_qr_escpos(limpio) {
                bytes.extend_from_slice(&[0x1B, 0x61, 0x01]);
                bytes.extend_from_slice(&codificar("\n"));
                bytes.extend_from_slice(&qr_bytes);
                bytes.extend_from_slice(&codificar("\n"));
                bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);
            }
        }
    }

    bytes.extend_from_slice(&[0x1B, 0x61, 0x01]);
    bytes.extend_from_slice(&codificar(&format!("\n{}\n\n\n", datos.pie)));
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]);

    if cfg.abrir_cajon_efectivo {
        bytes.extend_from_slice(&comando_abrir_cajon());
    }
    if cfg.cortar_papel {
        bytes.extend_from_slice(&[0x1D, 0x56, 66, 0]);
    }
    bytes
}

/// Envía bytes RAW ESC/POS a una impresora de red (puertos permitidos `9100`/`9101`),
/// bloqueando loopback (`BED-022`) y con timeouts explícitos de conexión, escritura y lectura (`3 s`).
pub fn enviar_tcp_9100(host: &str, puerto: u16, bytes: &[u8]) -> Result<(), ErrorMostrador> {
    let host_l = host.trim();
    if host_l.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Indicá la IP o hostname de la impresora TCP.".to_string(),
        ));
    }
    if !matches!(puerto, 9100 | 9101) {
        return Err(ErrorMostrador::Validacion(
            "Puerto de impresora TCP no permitido (use 9100 o 9101).".to_string(),
        ));
    }
    if host_l.eq_ignore_ascii_case("localhost") {
        return Err(ErrorMostrador::Validacion(
            "No se permite imprimir por TCP hacia localhost.".to_string(),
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
    if addrs
        .iter()
        .any(|a| !crate::escaner::es_ip_privada_rfc1918(a.ip()))
    {
        return Err(ErrorMostrador::Validacion(
            "Solo se permite imprimir por TCP hacia direcciones LAN privadas RFC1918 (10.x.x.x, 172.16–31.x.x o 192.168.x.x)."
                .to_string(),
        ));
    }
    let mut stream = TcpStream::connect_timeout(addr, Duration::from_secs(3)).map_err(|e| {
        ErrorMostrador::Io(format!("No se pudo conectar a la impresora {addr}: {e}"))
    })?;
    if let Err(err) = stream.set_write_timeout(Some(Duration::from_secs(3))) {
        eprintln!("No se pudo fijar timeout de escritura TCP: {err}");
    }
    if let Err(err) = stream.set_read_timeout(Some(Duration::from_secs(3))) {
        eprintln!("No se pudo fijar timeout de lectura TCP: {err}");
    }
    stream
        .write_all(bytes)
        .map_err(|e| ErrorMostrador::Io(format!("Error enviando datos ESC/POS a {addr}: {e}")))?;
    stream.flush().map_err(|e| {
        ErrorMostrador::Io(format!("Error vaciando buffer de impresora {addr}: {e}"))
    })?;
    Ok(())
}

/// Despacha un buffer RAW según la configuración activa (`tcp` o `spooler`) respetando copias.
pub fn enviar_por_config(cfg: &ConfigImpresora, bytes: &[u8]) -> Result<String, ErrorMostrador> {
    let copias = usize::try_from(cfg.copias.clamp(1, 5)).unwrap_or(1);
    let mut payload = Vec::with_capacity(bytes.len().saturating_mul(copias));
    for _ in 0..copias {
        payload.extend_from_slice(bytes);
    }
    match cfg.tipo_conexion.as_str() {
        "tcp" => {
            enviar_tcp_9100(&cfg.host_tcp, cfg.puerto_tcp, &payload)?;
            Ok(format!(
                "Impresión enviada por TCP a {}:{} ({copias} copia(s)).",
                cfg.host_tcp, cfg.puerto_tcp
            ))
        }
        "spooler" => {
            enviar_spooler_windows(&cfg.nombre_spooler, &payload)?;
            Ok(format!(
                "Impresión RAW enviada al spooler '{}' ({copias} copia(s)).",
                cfg.nombre_spooler
            ))
        }
        _ => Ok(format!(
            "Ticket ESC/POS generado ({} bytes, {} cols).",
            payload.len(),
            columnas_por_ancho(cfg.ancho_mm)
        )),
    }
}

#[cfg(target_os = "windows")]
fn ejecutar_powershell_con_timeout(
    mut cmd: std::process::Command,
    timeout: Duration,
    contexto: &str,
) -> Result<(bool, Vec<u8>, Vec<u8>), ErrorMostrador> {
    use std::io::Read;
    use std::process::Stdio;
    use std::time::Instant;
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo invocar {contexto}: {e}")))?;
    // Drenar stdout y stderr en hilos concurrentes antes de wait() para evitar deadlock de pipe en Windows.
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let lector_stdout = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut s) = stdout_pipe {
            if let Err(err) = s.read_to_end(&mut buf) {
                eprintln!("Error leyendo stdout del subproceso: {err}");
            }
        }
        buf
    });
    let lector_stderr = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut s) = stderr_pipe {
            if let Err(err) = s.read_to_end(&mut buf) {
                eprintln!("Error leyendo stderr del subproceso: {err}");
            }
        }
        buf
    });
    let esperar_lector = |h: std::thread::JoinHandle<Vec<u8>>, canal: &str| -> Vec<u8> {
        match h.join() {
            Ok(b) => b,
            Err(_) => {
                eprintln!("El hilo lector de {canal} de {contexto} finalizó de forma inesperada.");
                Vec::new()
            }
        }
    };
    let inicio = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if inicio.elapsed() >= timeout {
                    if let Err(err) = child.kill() {
                        eprintln!("No se pudo finalizar {contexto} tras timeout: {err}");
                    }
                    if let Err(err) = child.wait() {
                        eprintln!("Error esperando cierre de {contexto}: {err}");
                    }
                    drop(esperar_lector(lector_stdout, "stdout"));
                    drop(esperar_lector(lector_stderr, "stderr"));
                    return Err(ErrorMostrador::Io(format!(
                        "{contexto} superó el tiempo máximo ({} s).",
                        timeout.as_secs()
                    )));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                drop(esperar_lector(lector_stdout, "stdout"));
                drop(esperar_lector(lector_stderr, "stderr"));
                return Err(ErrorMostrador::Io(format!(
                    "Error esperando {contexto}: {e}"
                )));
            }
        }
    };
    let stdout = esperar_lector(lector_stdout, "stdout");
    let stderr = esperar_lector(lector_stderr, "stderr");
    Ok((status.success(), stdout, stderr))
}

#[cfg(target_os = "windows")]
fn generar_nombre_tmp_raw() -> std::path::PathBuf {
    use rand::RngCore;
    let mut rnd = [0_u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut rnd);
    std::env::temp_dir().join(format!("mostrador_raw_{}.bin", hex::encode(rnd)))
}

/// Envía bytes RAW al Print Spooler de Windows (soporta impresoras USB locales **no compartidas**)
/// invocando `winspool.drv` Unicode mediante `Add-Type` sin ventana y sin interpolar entradas.
pub fn enviar_spooler_windows(nombre_impresora: &str, bytes: &[u8]) -> Result<(), ErrorMostrador> {
    let nombre = nombre_impresora.trim();
    if nombre.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "Indicá el nombre exacto de la impresora en Windows.".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let ruta_tmp = generar_nombre_tmp_raw();
        std::fs::write(&ruta_tmp, bytes).map_err(|e| {
            ErrorMostrador::Io(format!("No se pudo escribir archivo temporal: {e}"))
        })?;

        let script = r#"
$ErrorActionPreference = 'Stop'
$printer = $env:MOSTRADOR_PRINTER
$filePath = $env:MOSTRADOR_RAW_FILE
if ([string]::IsNullOrWhiteSpace($printer)) { throw 'Nombre de impresora vacío' }
if (-not (Test-Path -LiteralPath $filePath)) { throw 'Archivo temporal no encontrado' }
$src = @'
using System;
using System.IO;
using System.Runtime.InteropServices;
public static class MostradorRawSpooler {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinterW(string pPrinterName, out IntPtr phPrinter, IntPtr pDefault);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool StartDocPrinterW(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndDocPrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool StartPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
    public static void Send(string printerName, string path) {
        byte[] data = File.ReadAllBytes(path);
        IntPtr hPrinter;
        if (!OpenPrinterW(printerName, out hPrinter, IntPtr.Zero)) {
            throw new InvalidOperationException("OpenPrinterW falló (código " + Marshal.GetLastWin32Error() + ")");
        }
        try {
            var di = new DOCINFOW { pDocName = "Mostrador RAW", pDataType = "RAW" };
            if (!StartDocPrinterW(hPrinter, 1, di)) {
                throw new InvalidOperationException("StartDocPrinterW falló (código " + Marshal.GetLastWin32Error() + ")");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new InvalidOperationException("StartPagePrinter falló (código " + Marshal.GetLastWin32Error() + ")");
                }
                try {
                    int written;
                    if (!WritePrinter(hPrinter, data, data.Length, out written) || written != data.Length) {
                        throw new InvalidOperationException("WritePrinter incompleto (código " + Marshal.GetLastWin32Error() + ")");
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
'@
if (-not ('MostradorRawSpooler' -as [type])) {
    Add-Type -TypeDefinition $src -Language CSharp | Out-Null
}
[MostradorRawSpooler]::Send($printer, $filePath)
"#;

        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script,
        ])
        .env("MOSTRADOR_PRINTER", nombre)
        .env("MOSTRADOR_RAW_FILE", &ruta_tmp)
        .creation_flags(CREATE_NO_WINDOW);
        let res = ejecutar_powershell_con_timeout(cmd, Duration::from_secs(15), "Print Spooler");

        if let Err(err) = std::fs::remove_file(&ruta_tmp) {
            eprintln!("No se pudo eliminar archivo temporal ESC/POS: {err}");
        }

        let (exito, _stdout, stderr) = res?;
        if exito {
            Ok(())
        } else {
            let detalle = String::from_utf8_lossy(&stderr).trim().to_string();
            Err(ErrorMostrador::Io(if detalle.is_empty() {
                "El spooler de Windows no pudo enviar el trabajo RAW.".to_string()
            } else {
                format!("Error del spooler de Windows: {detalle}")
            }))
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if bytes.is_empty() {
            return Err(ErrorMostrador::Validacion(
                "No hay datos ESC/POS para enviar.".to_string(),
            ));
        }
        Err(ErrorMostrador::Validacion(
            "El envío por Windows Print Spooler solo está disponible en Windows.".to_string(),
        ))
    }
}

/// Enumera las impresoras instaladas en el sistema operativo (sin crear ventanas ni compartir por SMB).
pub fn listar_impresoras_sistema() -> Result<Vec<InfoImpresora>, ErrorMostrador> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$items = @(Get-CimInstance -ClassName Win32_Printer | ForEach-Object {
    $estado = switch ($_.PrinterStatus) {
        1 { 'otra' }
        2 { 'desconocida' }
        3 { 'lista' }
        4 { 'imprimiendo' }
        5 { 'calentando' }
        default { if ($_.WorkOffline) { 'sin_conexion' } else { 'lista' } }
    }
    if ($_.WorkOffline) { $estado = 'sin_conexion' }
    [PSCustomObject]@{
        nombre = [string]$_.Name
        puerto = [string]$_.PortName
        driver = [string]$_.DriverName
        predeterminada = [bool]$_.Default
        compartida = [bool]$_.Shared
        estado = $estado
    }
})
ConvertTo-Json -InputObject $items -Compress
"#;

        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW);
        let (exito, stdout_raw, stderr_raw) = ejecutar_powershell_con_timeout(
            cmd,
            Duration::from_secs(10),
            "enumerador de impresoras",
        )?;

        if !exito {
            let err = String::from_utf8_lossy(&stderr_raw).trim().to_string();
            return Err(ErrorMostrador::Io(format!(
                "No se pudieron consultar impresoras de Windows: {err}"
            )));
        }
        let stdout = String::from_utf8_lossy(&stdout_raw);
        let limpio = stdout.trim();
        if limpio.is_empty() || limpio == "null" {
            return Ok(Vec::new());
        }
        let impresoras: Vec<InfoImpresora> = serde_json::from_str(limpio).map_err(|e| {
            ErrorMostrador::Io(format!("Respuesta inesperada listando impresoras: {e}"))
        })?;
        Ok(impresoras)
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

type FilaConfigImpresora = (String, i64, String, i64, String, i64, i64, i64, i64);

/// Obtiene la configuración actual de impresora desde SQLite (incluyendo `codepage_escpos` del perfil).
pub fn obtener_config_impresora(conn: &Connection) -> Result<ConfigImpresora, ErrorMostrador> {
    let row: Option<FilaConfigImpresora> = conn
        .query_row(
            "SELECT ic.tipo_conexion, ic.ancho_mm, ic.host_tcp, ic.puerto_tcp, ic.nombre_spooler,
                    ic.abrir_cajon_efectivo, ic.cortar_papel, ic.copias,
                    COALESCE((SELECT codepage_escpos FROM perfil_comercio WHERE id = 1), 19)
             FROM impresora_config ic WHERE ic.id = 1",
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
                    r.get(8)?,
                ))
            },
        )
        .optional()?;

    Ok(match row {
        Some((tipo, ancho, host, puerto, spooler, cajon, cortar, copias, cp)) => ConfigImpresora {
            tipo_conexion: tipo,
            ancho_mm: ancho,
            host_tcp: host,
            puerto_tcp: u16::try_from(puerto).unwrap_or(9100),
            nombre_spooler: spooler,
            abrir_cajon_efectivo: cajon != 0,
            cortar_papel: cortar != 0,
            copias,
            codepage_escpos: cp,
        },
        None => {
            let cp: i64 = conn
                .query_row(
                    "SELECT codepage_escpos FROM perfil_comercio WHERE id = 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(19);
            ConfigImpresora {
                codepage_escpos: cp,
                ..ConfigImpresora::default()
            }
        }
    })
}

/// Guarda y valida la configuración de impresora térmica de forma atómica en transacción.
pub fn guardar_config_impresora(
    conn: &mut Connection,
    cfg: &ConfigImpresora,
) -> Result<ConfigImpresora, ErrorMostrador> {
    if !matches!(cfg.tipo_conexion.as_str(), "navegador" | "tcp" | "spooler") {
        return Err(ErrorMostrador::Validacion(
            "El tipo de conexión debe ser 'navegador', 'tcp' o 'spooler'.".to_string(),
        ));
    }
    if cfg.tipo_conexion == "tcp" && !matches!(cfg.puerto_tcp, 9100 | 9101) {
        return Err(ErrorMostrador::Validacion(
            "El puerto TCP de la impresora debe ser 9100 o 9101.".to_string(),
        ));
    }
    let ancho = if cfg.ancho_mm <= 58 { 58 } else { 80 };
    let copias = cfg.copias.clamp(1, 5);
    let cp = cfg.codepage_escpos.clamp(0, 255);
    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;
    tx.execute(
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
            ahora,
        ],
    )?;
    tx.execute(
        "UPDATE perfil_comercio SET codepage_escpos = ?1, actualizado_en = ?2 WHERE id = 1",
        params![cp, ahora],
    )?;
    let guardada = obtener_config_impresora(&tx)?;
    tx.commit()?;
    Ok(guardada)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::BaseDatos;

    #[test]
    fn enviar_tcp_9100_bloquea_ips_no_rfc1918() {
        for host in [
            "127.0.0.1",
            "::1",
            "localhost",
            "169.254.169.254",
            "224.0.0.1",
            "8.8.8.8",
            "0.0.0.0",
            "100.64.0.1",
        ] {
            assert!(
                enviar_tcp_9100(host, 9100, b"test").is_err(),
                "debió bloquear {host}"
            );
        }
    }

    #[test]
    fn codepage_escpos_codifica_segun_tabla_configurada() {
        assert_eq!(texto_a_codepage("€", 19), vec![0xD5]);
        assert_eq!(texto_a_codepage("€", 2), vec![b'?']);
        assert_eq!(texto_a_codepage("ÁÍÓÚ", 0), b"AIOU".to_vec());
        assert_eq!(texto_a_codepage("á€", 16), vec![0xE1, 0x80]);
        assert_eq!(texto_a_codepage("niño café", 99), b"nino cafe".to_vec());

        let cfg = ConfigImpresora {
            codepage_escpos: 16,
            ..ConfigImpresora::default()
        };
        let bytes = generar_bytes_ticket(
            &DatosTicket {
                comercio: "Café".to_string(),
                subtitulo: String::new(),
                numero: "#1".to_string(),
                fecha: "2026-12-28".to_string(),
                cliente: String::new(),
                items: Vec::new(),
                total_texto: "$ 100,00".to_string(),
                pagos: Vec::new(),
                vuelto_texto: None,
                qr_contenido: None,
                pie: "Gracias".to_string(),
            },
            &cfg,
        );
        assert!(bytes.starts_with(&[0x1B, 0x40, 0x1B, 0x74, 16]));
        // 'é' en WPC1252 es 0xE9 (no 0x82 de PC858).
        assert!(bytes.contains(&0xE9));
        assert!(!bytes.contains(&0x82));
    }

    #[test]
    fn guardar_config_impresora_es_transaccional() -> Result<(), ErrorMostrador> {
        let bd = BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let cfg = ConfigImpresora {
                tipo_conexion: "tcp".to_string(),
                ancho_mm: 58,
                host_tcp: "192.168.1.25".to_string(),
                puerto_tcp: 9100,
                nombre_spooler: String::new(),
                abrir_cajon_efectivo: true,
                cortar_papel: true,
                copias: 2,
                codepage_escpos: 16,
            };
            let guardada = guardar_config_impresora(conn, &cfg)?;
            assert_eq!(guardada.codepage_escpos, 16);
            assert_eq!(guardada.ancho_mm, 58);
            let cp_perfil: i64 = conn.query_row(
                "SELECT codepage_escpos FROM perfil_comercio WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(cp_perfil, 16);
            Ok(())
        })
    }
}
