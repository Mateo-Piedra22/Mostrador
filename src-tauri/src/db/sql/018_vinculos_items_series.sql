-- Migración 018: vínculo explícito de serie en ítems de venta y de variante/serie
-- en ítems de presupuesto, con índices líderes para las FKs nuevas (A4).
-- La aplicación de columnas es idempotente desde `migraciones::aplicar_vinculos_items_018`.
ALTER TABLE venta_items ADD COLUMN serie_id INTEGER REFERENCES producto_series(id) ON DELETE SET NULL;
ALTER TABLE presupuesto_items ADD COLUMN variante_id INTEGER REFERENCES producto_variantes(id) ON DELETE SET NULL;
ALTER TABLE presupuesto_items ADD COLUMN serie_id INTEGER REFERENCES producto_series(id) ON DELETE SET NULL;
ALTER TABLE movimientos_stock ADD COLUMN variante_id INTEGER REFERENCES producto_variantes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_venta_items_serie_id ON venta_items(serie_id);
CREATE INDEX IF NOT EXISTS idx_presupuesto_items_variante_id ON presupuesto_items(variante_id);
CREATE INDEX IF NOT EXISTS idx_presupuesto_items_serie_id ON presupuesto_items(serie_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_stock_variante_id ON movimientos_stock(variante_id);
