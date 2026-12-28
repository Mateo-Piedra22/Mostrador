-- Migración 016: snapshot de componentes de combos en `venta_items` (N-P2-18)
-- y paso de `ON DELETE CASCADE` a `ON DELETE RESTRICT` en tablas históricas
-- (`venta_item_lotes.{producto_id,lote_id}` y `cliente_movimientos.cliente_id`, N-P3-05).
--
-- Nota: `migraciones.rs` aplica de forma idempotente el `ALTER TABLE venta_items`
-- y la reconstrucción segura de `venta_item_lotes` y `cliente_movimientos`
-- ejecutando `PRAGMA foreign_keys = OFF` fuera de la transacción y validando
-- `PRAGMA foreign_key_check` antes de confirmar.

ALTER TABLE venta_items ADD COLUMN componentes_snapshot_json TEXT;

CREATE TABLE IF NOT EXISTS venta_item_lotes_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    lote_id INTEGER NOT NULL,
    cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT,
    FOREIGN KEY (lote_id) REFERENCES producto_lotes(id) ON DELETE RESTRICT
);

INSERT INTO venta_item_lotes_nueva (id, venta_id, producto_id, lote_id, cantidad_milli)
SELECT id, venta_id, producto_id, lote_id, cantidad_milli FROM venta_item_lotes;

DROP TABLE venta_item_lotes;
ALTER TABLE venta_item_lotes_nueva RENAME TO venta_item_lotes;

CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_venta_id ON venta_item_lotes(venta_id);
CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_producto_id ON venta_item_lotes(producto_id);
CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_lote_id ON venta_item_lotes(lote_id);

CREATE TABLE IF NOT EXISTS cliente_movimientos_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL,
    referencia_id INTEGER,
    monto_centavos INTEGER NOT NULL,
    medio_pago_codigo TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT
);

INSERT INTO cliente_movimientos_nueva
    (id, cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota)
SELECT id, cliente_id, fecha, tipo, referencia_id, monto_centavos, medio_pago_codigo, nota
FROM cliente_movimientos;

DROP TABLE cliente_movimientos;
ALTER TABLE cliente_movimientos_nueva RENAME TO cliente_movimientos;

CREATE INDEX IF NOT EXISTS idx_cliente_mov_cliente ON cliente_movimientos(cliente_id, fecha);
