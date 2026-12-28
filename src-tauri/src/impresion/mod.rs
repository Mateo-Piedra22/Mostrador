//! Módulo de impresión térmica ESC/POS y generación de etiquetas vectoriales (Fase 4).

pub mod comprobante;
pub mod escpos;
pub mod etiquetas;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::escpos::{
        columnas_por_ancho, comando_abrir_cajon, generar_bytes_ticket, texto_a_pc858,
        ConfigImpresora, DatosTicket, LineaTicket,
    };
    use super::etiquetas::{calcular_dv_ean13, generar_svg_code128, generar_svg_ean13};

    #[test]
    fn codifica_pc858_y_genera_ticket_con_cajon() {
        let bytes_es = texto_a_pc858("Niño café $100");
        assert!(bytes_es.contains(&0xA4)); // ñ
        assert!(bytes_es.contains(&0x82)); // é
        assert_eq!(columnas_por_ancho(58), 32);
        assert_eq!(columnas_por_ancho(80), 48);
        assert_eq!(comando_abrir_cajon(), vec![0x1B, 0x70, 0x00, 25, 250]);

        let cfg = ConfigImpresora {
            ancho_mm: 58,
            abrir_cajon_efectivo: true,
            cortar_papel: true,
            ..ConfigImpresora::default()
        };
        let bytes = generar_bytes_ticket(
            &DatosTicket {
                comercio: "Mostrador".to_string(),
                subtitulo: "ArgenPOS Lite".to_string(),
                numero: "#1001".to_string(),
                fecha: "27/12/2026".to_string(),
                cliente: "Consumidor final".to_string(),
                items: vec![LineaTicket {
                    nombre: "Yerba 1kg".to_string(),
                    cantidad_texto: "1 u.".to_string(),
                    total_texto: "$ 4.000,00".to_string(),
                }],
                total_texto: "$ 4.000,00".to_string(),
                pagos: vec![("Efectivo".to_string(), "$ 4.000,00".to_string())],
                vuelto_texto: None,
                qr_contenido: Some("https://www.afip.gob.ar/fe/qr/?p=TEST".to_string()),
                pie: "¡Gracias por su compra!".to_string(),
            },
            &cfg,
        );
        assert!(bytes.windows(5).any(|w| w == [0x1B, 0x70, 0x00, 25, 250]));
        assert!(bytes.ends_with(&[0x1D, 0x56, 66, 0]));
    }

    #[test]
    fn genera_svg_ean13_y_code128() {
        assert_eq!(calcular_dv_ean13("779000112233"), Some('9'));
        let svg_ean = generar_svg_ean13("779000112233").unwrap();
        assert!(svg_ean.contains("7790001122339"));
        assert!(svg_ean.contains("<svg"));

        let svg_128 = generar_svg_code128("SKU-ABC-01").unwrap();
        assert!(svg_128.contains("SKU-ABC-01"));
        assert!(svg_128.contains("<rect"));

        // BE-30: DV EAN-13 inválido en 13 dígitos debe rechazarse
        assert!(generar_svg_ean13("7790895000998").is_err());

        // BE-30: Escape de comillas dobles/simples en aria-label y geometría JSX segura
        let svg_xss = generar_svg_code128("ABC\" onmouseover=\"alert(1)").unwrap();
        assert!(!svg_xss.contains("onmouseover=\"alert"));
        assert!(svg_xss.contains("&quot;"));

        let geom = super::etiquetas::generar_geometria_code128("SKU-12").unwrap();
        assert!(!geom.bars.is_empty());
        assert_eq!(geom.formato, "code128");
    }
}
