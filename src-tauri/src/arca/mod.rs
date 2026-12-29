//! Módulo de facturación electrónica ARCA/AFIP real (WSAA CMS/PKCS#7, WSFEv1 RG 5616/5614, QR v1)
//! y cobros digitales reales (Transferencias 3.0 EMVCo y Mercado Pago Orders/Point) (Fase 10).

pub mod certificados;
pub mod cobros_digitales;
pub mod mercadopago;
pub mod qr_matriz;
pub mod secretos;
pub mod transporte;
pub mod wsaa;
pub mod wsfe;

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
