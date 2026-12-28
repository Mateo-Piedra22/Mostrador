-- Migración 3: Historial de precios y reglas configurables de balanzas EAN-13 (Fase 3)

CREATE TABLE IF NOT EXISTS historial_precios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    producto_id INTEGER NOT NULL,
    sku TEXT NOT NULL,
    producto_nombre TEXT NOT NULL,
    campo TEXT NOT NULL,
    valor_anterior_centavos INTEGER NOT NULL,
    valor_nuevo_centavos INTEGER NOT NULL,
    origen TEXT NOT NULL,
    motivo TEXT NOT NULL DEFAULT '',
    usuario_id INTEGER,
    usuario_nombre TEXT NOT NULL DEFAULT 'sistema',
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_historial_precios_prod ON historial_precios(producto_id, fecha);
CREATE INDEX IF NOT EXISTS idx_historial_precios_fecha ON historial_precios(fecha);

CREATE TABLE IF NOT EXISTS balanza_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    habilitada INTEGER NOT NULL DEFAULT 1,
    prefijo_peso TEXT NOT NULL DEFAULT '20',
    prefijo_precio TEXT NOT NULL DEFAULT '21',
    largo_codigo INTEGER NOT NULL DEFAULT 5 CHECK (largo_codigo BETWEEN 3 AND 7),
    largo_valor INTEGER NOT NULL DEFAULT 5 CHECK (largo_valor BETWEEN 3 AND 7),
    decimales_peso INTEGER NOT NULL DEFAULT 3 CHECK (decimales_peso BETWEEN 0 AND 4),
    decimales_precio INTEGER NOT NULL DEFAULT 2 CHECK (decimales_precio BETWEEN 0 AND 3),
    actualizado_en TEXT NOT NULL
);
