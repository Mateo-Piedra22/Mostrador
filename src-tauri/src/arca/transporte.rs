//! Capa de transporte HTTPS inyectable (`rustls` + `ring` con TLS verificado y `TransporteMock` para pruebas).

use std::time::Duration;

use crate::error::ErrorMostrador;

/// Respuesta HTTP simple (código de estado y cuerpo UTF-8).
#[derive(Debug, Clone)]
pub struct RespuestaHttp {
    /// Código HTTP (`200`, `201`, `400`, `500`, etc.).
    pub status: u16,
    /// Cuerpo de la respuesta como texto UTF-8.
    pub cuerpo: String,
}

/// Interfaz síncrona para solicitudes SOAP/XML y JSON hacia ARCA y Mercado Pago.
pub trait TransporteHttp: Send + Sync {
    /// Envía un envelope SOAP 1.1 por `POST` con `Content-Type: text/xml; charset=utf-8` y `SOAPAction`.
    fn post_soap(
        &self,
        url: &str,
        soap_action: &str,
        cuerpo_xml: &str,
    ) -> Result<RespuestaHttp, ErrorMostrador>;

    /// Ejecuta una solicitud REST JSON autenticada (`GET`, `POST`, `DELETE`) con header `Authorization: Bearer`.
    fn request_json(
        &self,
        metodo: &str,
        url: &str,
        bearer_token: &str,
        idempotency_key: Option<&str>,
        cuerpo_json: Option<&str>,
    ) -> Result<RespuestaHttp, ErrorMostrador>;
}

/// Cliente HTTPS real basado en `reqwest::blocking` + `rustls` (`ring`), sin OpenSSL C ni certificados ignorados.
pub struct TransporteReqwest {
    client: reqwest::blocking::Client,
}

impl TransporteReqwest {
    /// Inicializa el cliente HTTP con TLS verificado y timeouts estrictos (`15s` conexión / `30s` solicitud).
    pub fn nuevo() -> Result<Self, ErrorMostrador> {
        // Asegura que el proveedor criptográfico pure-Rust `ring` esté instalado (idempotente).
        #[allow(deprecated)]
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            if let Err(_ya_instalado) = rustls::crypto::ring::default_provider().install_default() {
                // Otro hilo instaló el proveedor simultáneamente; es seguro continuar.
            }
        }
        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| {
                ErrorMostrador::Io(format!("No se pudo inicializar cliente HTTPS: {e}"))
            })?;
        Ok(Self { client })
    }
}

impl TransporteHttp for TransporteReqwest {
    fn post_soap(
        &self,
        url: &str,
        soap_action: &str,
        cuerpo_xml: &str,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        if !url.starts_with("https://") {
            return Err(ErrorMostrador::Validacion(
                "Las conexiones SOAP con ARCA deben usar HTTPS obligatorio.".to_string(),
            ));
        }
        let resp = self
            .client
            .post(url)
            .header("Content-Type", "text/xml; charset=utf-8")
            .header("SOAPAction", format!("\"{soap_action}\""))
            .body(cuerpo_xml.to_string())
            .send()
            .map_err(|e| {
                ErrorMostrador::Io(format!("Error de red contactando servicio ARCA: {e}"))
            })?;
        let status = resp.status().as_u16();
        let cuerpo = resp.text().map_err(|e| {
            ErrorMostrador::Io(format!("No se pudo leer respuesta SOAP de ARCA: {e}"))
        })?;
        Ok(RespuestaHttp { status, cuerpo })
    }

    fn request_json(
        &self,
        metodo: &str,
        url: &str,
        bearer_token: &str,
        idempotency_key: Option<&str>,
        cuerpo_json: Option<&str>,
    ) -> Result<RespuestaHttp, ErrorMostrador> {
        if !url.starts_with("https://") {
            return Err(ErrorMostrador::Validacion(
                "Las conexiones con Mercado Pago deben usar HTTPS obligatorio.".to_string(),
            ));
        }
        let mut req = match metodo.to_ascii_uppercase().as_str() {
            "GET" => self.client.get(url),
            "POST" => self.client.post(url),
            "DELETE" => self.client.delete(url),
            "PUT" => self.client.put(url),
            otro => {
                return Err(ErrorMostrador::Validacion(format!(
                    "Método HTTP no soportado: {otro}"
                )));
            }
        };
        if !bearer_token.trim().is_empty() {
            req = req.bearer_auth(bearer_token.trim());
        }
        req = req.header("Accept", "application/json");
        if let Some(key) = idempotency_key {
            if !key.trim().is_empty() {
                req = req.header("X-Idempotency-Key", key.trim());
            }
        }
        if let Some(body) = cuerpo_json {
            req = req
                .header("Content-Type", "application/json")
                .body(body.to_string());
        }
        let resp = req
            .send()
            .map_err(|e| ErrorMostrador::Io(format!("Error de red con proveedor de pagos: {e}")))?;
        let status = resp.status().as_u16();
        let cuerpo = resp
            .text()
            .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer respuesta JSON: {e}")))?;
        Ok(RespuestaHttp { status, cuerpo })
    }
}

/// Transporte simulado en memoria para pruebas unitarias deterministas sin acceso a red.
#[cfg(test)]
pub mod mock {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use super::{RespuestaHttp, TransporteHttp};
    use crate::error::ErrorMostrador;

    /// Registro de una llamada interceptada por [`TransporteMock`].
    #[derive(Debug, Clone)]
    pub struct LlamadaMock {
        /// Método HTTP (`POST`, `GET`, `DELETE`, `SOAP`).
        pub metodo: String,
        /// URL destino.
        pub url: String,
        /// `SOAPAction` si fue una llamada SOAP.
        pub soap_action: Option<String>,
        /// Cuerpo enviado.
        pub cuerpo: String,
    }

    /// Cola FIFO de respuestas enlatadas para probar contratos SOAP/JSON.
    #[derive(Default)]
    pub struct TransporteMock {
        respuestas: Mutex<VecDeque<RespuestaHttp>>,
        llamadas: Mutex<Vec<LlamadaMock>>,
    }

    impl TransporteMock {
        /// Crea un mock con respuestas en orden FIFO.
        #[must_use]
        pub fn con_respuestas(lista: Vec<RespuestaHttp>) -> Self {
            Self {
                respuestas: Mutex::new(lista.into_iter().collect()),
                llamadas: Mutex::new(Vec::new()),
            }
        }

        /// Devuelve todas las llamadas registradas hasta el momento.
        #[must_use]
        pub fn llamadas(&self) -> Vec<LlamadaMock> {
            self.llamadas.lock().map(|g| g.clone()).unwrap_or_default()
        }
    }

    impl TransporteHttp for TransporteMock {
        fn post_soap(
            &self,
            url: &str,
            soap_action: &str,
            cuerpo_xml: &str,
        ) -> Result<RespuestaHttp, ErrorMostrador> {
            if let Ok(mut log) = self.llamadas.lock() {
                log.push(LlamadaMock {
                    metodo: "SOAP".to_string(),
                    url: url.to_string(),
                    soap_action: Some(soap_action.to_string()),
                    cuerpo: cuerpo_xml.to_string(),
                });
            }
            let mut q = self
                .respuestas
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock mock".to_string()))?;
            q.pop_front().ok_or_else(|| {
                ErrorMostrador::Io(format!(
                    "Sin respuesta mock para SOAP {url} ({soap_action})"
                ))
            })
        }

        fn request_json(
            &self,
            metodo: &str,
            url: &str,
            _bearer_token: &str,
            _idempotency_key: Option<&str>,
            cuerpo_json: Option<&str>,
        ) -> Result<RespuestaHttp, ErrorMostrador> {
            if let Ok(mut log) = self.llamadas.lock() {
                log.push(LlamadaMock {
                    metodo: metodo.to_string(),
                    url: url.to_string(),
                    soap_action: None,
                    cuerpo: cuerpo_json.unwrap_or("").to_string(),
                });
            }
            let mut q = self
                .respuestas
                .lock()
                .map_err(|_| ErrorMostrador::Io("Lock mock".to_string()))?;
            q.pop_front().ok_or_else(|| {
                ErrorMostrador::Io(format!("Sin respuesta mock para {metodo} {url}"))
            })
        }
    }
}
