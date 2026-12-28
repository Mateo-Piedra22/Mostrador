//! Generación local de matriz QR (`qrcode` pure-Rust) para renderizado SVG declarativo sin CDN externo.

use qrcode::{Color, EcLevel, QrCode};
use serde::{Deserialize, Serialize};

use crate::error::ErrorMostrador;

/// Rectángulo negro horizontal agrupado dentro de una matriz QR.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QrRect {
    /// Coordenada X en módulos QR (incluye quiet zone).
    pub x: u32,
    /// Coordenada Y en módulos QR (incluye quiet zone).
    pub y: u32,
    /// Ancho en módulos QR (`>= 1`).
    pub w: u32,
    /// Alto en módulos QR (`1`).
    pub h: u32,
}

/// Geometría compacta de un código QR lista para `<svg>` declarativo en React JSX.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QrGeometria {
    /// Dimensión cuadrada total del `viewBox` (incluye margen silencioso de 2 módulos por lado).
    pub size: u32,
    /// Rectángulos oscuros agrupados por fila para reducir nodos DOM.
    pub rects: Vec<QrRect>,
}

/// Codifica `payload` en una matriz QR (nivel de corrección M) con quiet zone de 2 módulos.
pub fn generar_qr_svg_geometria(payload: &str) -> Result<QrGeometria, ErrorMostrador> {
    let limpio = payload.trim();
    if limpio.is_empty() {
        return Err(ErrorMostrador::Validacion(
            "El contenido del código QR está vacío.".to_string(),
        ));
    }
    let code = QrCode::with_error_correction_level(limpio.as_bytes(), EcLevel::M)
        .map_err(|e| ErrorMostrador::Validacion(format!("No se pudo generar el código QR: {e}")))?;

    let quiet = 2_u32;
    let width = code.width();
    let width_u32 = u32::try_from(width)
        .map_err(|_| ErrorMostrador::Validacion("Dimensión QR fuera de rango.".to_string()))?;
    let colors = code.to_colors();
    let mut rects = Vec::new();

    for y in 0..width {
        let mut x = 0_usize;
        while x < width {
            if colors.get(y * width + x) == Some(&Color::Dark) {
                let start = x;
                while x < width && colors.get(y * width + x) == Some(&Color::Dark) {
                    x += 1;
                }
                let rx = u32::try_from(start).unwrap_or(0) + quiet;
                let ry = u32::try_from(y).unwrap_or(0) + quiet;
                let rw = u32::try_from(x - start).unwrap_or(1);
                rects.push(QrRect {
                    x: rx,
                    y: ry,
                    w: rw,
                    h: 1,
                });
            } else {
                x += 1;
            }
        }
    }

    Ok(QrGeometria {
        size: width_u32 + quiet * 2,
        rects,
    })
}
