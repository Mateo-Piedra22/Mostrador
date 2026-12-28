-- Migración 011: idempotencia de confirmación de ventas (P0-C) y lease
-- atómico para el reclamo de ítems de la cola outbox ARCA (P0-D).

CREATE TABLE IF NOT EXISTS ventas_idempotencia (
    clave TEXT PRIMARY KEY,
    venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    payload_hash TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ventas_idempotencia_venta_id ON ventas_idempotencia(venta_id);
CREATE INDEX IF NOT EXISTS idx_ventas_idempotencia_usuario_id ON ventas_idempotencia(usuario_id);

-- SQLite no soporta ADD COLUMN IF NOT EXISTS; migraciones.rs ejecuta
-- esta versión una única vez por base de datos.
ALTER TABLE cola_arca ADD COLUMN proceso_id TEXT;
ALTER TABLE cola_arca ADD COLUMN lease_expira_en TEXT;

CREATE INDEX IF NOT EXISTS idx_cola_arca_lease ON cola_arca(estado, lease_expira_en);
