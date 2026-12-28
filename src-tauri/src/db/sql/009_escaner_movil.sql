-- Migración 009: borradores idempotentes de conteo móvil por escáner QR (Fase 15).

CREATE TABLE IF NOT EXISTS conteos_moviles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    idempotency_key TEXT NOT NULL UNIQUE,
    codigo TEXT NOT NULL,
    producto_id INTEGER,
    sku TEXT NOT NULL DEFAULT '',
    nombre_producto TEXT NOT NULL DEFAULT '',
    cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
    dispositivo_nombre TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aplicado', 'descartado')),
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_conteos_moviles_estado_id ON conteos_moviles(estado, id DESC);
CREATE INDEX IF NOT EXISTS idx_conteos_moviles_producto_id ON conteos_moviles(producto_id);
