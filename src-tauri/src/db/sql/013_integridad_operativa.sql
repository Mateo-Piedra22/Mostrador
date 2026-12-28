-- Migración 013: integridad operativa (P1-16 / P2-06).
--
-- 1) Un solo turno de caja abierto por caja física.
--    Si existieran datos históricos con dos turnos abiertos en la misma caja,
--    la creación del índice único falla de forma explícita en lugar de dejar
--    pasar el estado inconsistente. En bases limpias (tests y producción normal)
--    la operación es idempotente gracias a IF NOT EXISTS.
--
-- 2) Tabla local de errores para el logging estructurado de Fase 21.
--
-- 3) Índices faltantes para purga de sesiones e intentos de login.
--
-- Nota sobre CHECK de no negatividad: NO se agregan CHECK constraints sobre tablas
-- con datos históricos (productos.stock_milli, cliente_movimientos.monto_centavos,
-- movimientos_caja.monto_centavos, ventas.*, etc.) porque una base real puede
-- contener valores negativos legítimos o heredados (stock negativo permitido por
-- configuración, saldos a favor, ajustes). Agregar un CHECK en una migración
-- aplicada sobre datos existentes haría fallar la apertura de la base. Las nuevas
-- validaciones de dominio se mantienen en la capa transaccional Rust.

CREATE TABLE IF NOT EXISTS registro_errores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origen TEXT NOT NULL,
    codigo TEXT NOT NULL DEFAULT '',
    mensaje TEXT NOT NULL,
    contexto TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_registro_errores_fecha ON registro_errores(creado_en);

CREATE UNIQUE INDEX IF NOT EXISTS uq_turnos_caja_abierto
    ON turnos_caja(caja_id) WHERE abierto = 1;

CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expira_en);
CREATE INDEX IF NOT EXISTS idx_intentos_login_fecha ON intentos_login(fecha);
