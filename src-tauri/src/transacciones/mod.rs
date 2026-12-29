//! Core transaccional ACID de Mostrador (Fase 2).
//!
//! Agrupa medios de pago dinámicos, carritos persistidos, caja con arqueo por billetes ARS,
//! clientes con cuenta corriente bidireccional, ventas N-mixtas, devoluciones prorrateadas
//! y presupuestos con vencimiento real.

pub mod caja;
pub mod carritos;
pub mod clientes;
pub mod devoluciones;
pub mod medios_pago;
pub mod presupuestos;
pub mod ventas;

#[cfg(test)]
#[path = "mod_tests.rs"]
mod tests;
