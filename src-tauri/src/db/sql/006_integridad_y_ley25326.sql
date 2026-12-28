-- Migración 6: Integridad de migración legacy, tokens de supervisor single-use, compras con usuario, variantes en venta y Ley 25.326 (Fase 7).

CREATE TABLE IF NOT EXISTS importaciones_legacy (
    hash_sha256 TEXT PRIMARY KEY,
    schema_origen INTEGER NOT NULL,
    resumen_json TEXT NOT NULL,
    importada_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS autorizaciones_supervisor (
    token_hash TEXT PRIMARY KEY,
    cajero_usuario_id INTEGER NOT NULL,
    supervisor_usuario_id INTEGER NOT NULL,
    permiso TEXT NOT NULL,
    creada_en TEXT NOT NULL,
    expira_en TEXT NOT NULL,
    usada INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (cajero_usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
    FOREIGN KEY (supervisor_usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_autorizaciones_exp ON autorizaciones_supervisor(expira_en, usada);

ALTER TABLE compras ADD COLUMN usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE clientes ADD COLUMN anonimizado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE venta_items ADD COLUMN variante_id INTEGER REFERENCES producto_variantes(id) ON DELETE SET NULL;
