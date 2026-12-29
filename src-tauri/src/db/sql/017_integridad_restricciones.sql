-- Migración 017: integridad referencial y restricciones de dominio (Fase F7).
--
-- 1) Reemplaza `ON DELETE CASCADE` peligrosos por `ON DELETE RESTRICT` en tablas
--    históricas y trazables:
--    - `proveedor_movimientos.proveedor_id`
--    - `movimientos_stock.producto_id`
--    - `historial_precios.producto_id`
--    - `producto_series.producto_id`
-- 2) Agrega claves foráneas `medio_pago_codigo -> medios_pago(codigo) ON DELETE RESTRICT`
--    con índice líder en `venta_pagos` y `devoluciones` (se omite en
--    `cliente_movimientos` porque admite `''` en anulaciones/saldos legacy).
-- 3) Agrega restricciones `CHECK` faltantes compatibles con el dominio:
--    - `historial_precios.{valor_anterior_centavos, valor_nuevo_centavos} >= 0`
--    - `producto_series.estado IN ('disponible', 'vendida', 'garantia', 'baja')`
--    - `venta_pagos.monto_centavos >= 0`, `venta_pagos.cuotas >= 1`
--    - `devoluciones.reembolso_centavos >= 0`, `devoluciones.repone_stock IN (0, 1)`
--
-- Nota: `migraciones.rs` aplica esta reconstrucción de forma idempotente con
-- `PRAGMA foreign_keys = OFF` fuera de la transacción y valida
-- `PRAGMA foreign_key_check` antes de confirmar.

CREATE TABLE IF NOT EXISTS proveedor_movimientos_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL,
    referencia_id INTEGER,
    monto_centavos INTEGER NOT NULL,
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE RESTRICT
);

INSERT INTO proveedor_movimientos_nueva
    (id, proveedor_id, fecha, tipo, referencia_id, monto_centavos, nota)
SELECT id, proveedor_id, fecha, tipo, referencia_id, monto_centavos, nota
FROM proveedor_movimientos;

DROP TABLE proveedor_movimientos;
ALTER TABLE proveedor_movimientos_nueva RENAME TO proveedor_movimientos;
CREATE INDEX IF NOT EXISTS idx_proveedor_movimientos_prov_id ON proveedor_movimientos(proveedor_id);

CREATE TABLE IF NOT EXISTS movimientos_stock_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    producto_id INTEGER NOT NULL,
    sku TEXT NOT NULL,
    producto_nombre TEXT NOT NULL,
    tipo TEXT NOT NULL,
    delta_milli INTEGER NOT NULL,
    stock_resultante_milli INTEGER NOT NULL,
    motivo TEXT NOT NULL DEFAULT '',
    referencia_id INTEGER,
    usuario_id INTEGER,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

INSERT INTO movimientos_stock_nueva
    (id, fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
     stock_resultante_milli, motivo, referencia_id, usuario_id)
SELECT id, fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
       stock_resultante_milli, motivo, referencia_id, usuario_id
FROM movimientos_stock;

DROP TABLE movimientos_stock;
ALTER TABLE movimientos_stock_nueva RENAME TO movimientos_stock;
CREATE INDEX IF NOT EXISTS idx_mov_stock_producto ON movimientos_stock(producto_id, fecha);
CREATE INDEX IF NOT EXISTS idx_movimientos_stock_usuario_id ON movimientos_stock(usuario_id);

CREATE TABLE IF NOT EXISTS historial_precios_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    producto_id INTEGER NOT NULL,
    sku TEXT NOT NULL,
    producto_nombre TEXT NOT NULL,
    campo TEXT NOT NULL,
    valor_anterior_centavos INTEGER NOT NULL CHECK (valor_anterior_centavos >= 0),
    valor_nuevo_centavos INTEGER NOT NULL CHECK (valor_nuevo_centavos >= 0),
    origen TEXT NOT NULL,
    motivo TEXT NOT NULL DEFAULT '',
    usuario_id INTEGER,
    usuario_nombre TEXT NOT NULL DEFAULT 'sistema',
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

INSERT INTO historial_precios_nueva
    (id, fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
     valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
SELECT id, fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
       valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre
FROM historial_precios;

DROP TABLE historial_precios;
ALTER TABLE historial_precios_nueva RENAME TO historial_precios;
CREATE INDEX IF NOT EXISTS idx_historial_precios_prod ON historial_precios(producto_id, fecha);
CREATE INDEX IF NOT EXISTS idx_historial_precios_fecha ON historial_precios(fecha);
CREATE INDEX IF NOT EXISTS idx_historial_precios_usuario_id ON historial_precios(usuario_id);

CREATE TABLE IF NOT EXISTS producto_series_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    variante_id INTEGER,
    serie TEXT NOT NULL UNIQUE COLLATE NOCASE,
    estado TEXT NOT NULL DEFAULT 'disponible' CHECK (estado IN ('disponible', 'vendida', 'garantia', 'baja')),
    venta_id INTEGER,
    garantia_dias INTEGER NOT NULL DEFAULT 180 CHECK (garantia_dias >= 0),
    nota TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT,
    FOREIGN KEY (variante_id) REFERENCES producto_variantes(id) ON DELETE SET NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL
);

INSERT INTO producto_series_nueva
    (id, producto_id, variante_id, serie, estado, venta_id, garantia_dias, nota, creado_en)
SELECT id, producto_id, variante_id, serie, estado, venta_id, garantia_dias, nota, creado_en
FROM producto_series;

DROP TABLE producto_series;
ALTER TABLE producto_series_nueva RENAME TO producto_series;
CREATE INDEX IF NOT EXISTS idx_producto_series_prod ON producto_series(producto_id, estado);
CREATE INDEX IF NOT EXISTS idx_producto_series_variante_id ON producto_series(variante_id);
CREATE INDEX IF NOT EXISTS idx_producto_series_venta_id ON producto_series(venta_id);

CREATE TABLE IF NOT EXISTS venta_pagos_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    medio_pago_codigo TEXT NOT NULL,
    monto_centavos INTEGER NOT NULL CHECK (monto_centavos >= 0),
    cuotas INTEGER NOT NULL DEFAULT 1 CHECK (cuotas >= 1),
    referencia TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (medio_pago_codigo) REFERENCES medios_pago(codigo) ON DELETE RESTRICT
);

INSERT INTO venta_pagos_nueva
    (id, venta_id, medio_pago_codigo, monto_centavos, cuotas, referencia)
SELECT id, venta_id, medio_pago_codigo, monto_centavos, cuotas, referencia
FROM venta_pagos;

DROP TABLE venta_pagos;
ALTER TABLE venta_pagos_nueva RENAME TO venta_pagos;
CREATE INDEX IF NOT EXISTS idx_venta_pagos_venta ON venta_pagos(venta_id);
CREATE INDEX IF NOT EXISTS idx_venta_pagos_medio_pago ON venta_pagos(medio_pago_codigo);

CREATE TABLE IF NOT EXISTS devoluciones_nueva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    venta_id INTEGER NOT NULL,
    turno_id INTEGER,
    usuario_id INTEGER,
    cliente_id INTEGER,
    medio_pago_codigo TEXT NOT NULL,
    reembolso_centavos INTEGER NOT NULL CHECK (reembolso_centavos >= 0),
    costo_centavos INTEGER NOT NULL,
    iva_centavos INTEGER NOT NULL DEFAULT 0,
    repone_stock INTEGER NOT NULL DEFAULT 1 CHECK (repone_stock IN (0, 1)),
    motivo TEXT NOT NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id),
    FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL,
    FOREIGN KEY (medio_pago_codigo) REFERENCES medios_pago(codigo) ON DELETE RESTRICT
);

INSERT INTO devoluciones_nueva
    (id, fecha, venta_id, turno_id, usuario_id, cliente_id, medio_pago_codigo,
     reembolso_centavos, costo_centavos, iva_centavos, repone_stock, motivo)
SELECT id, fecha, venta_id, turno_id, usuario_id, cliente_id, medio_pago_codigo,
       reembolso_centavos, costo_centavos, iva_centavos, repone_stock, motivo
FROM devoluciones;

DROP TABLE devoluciones;
ALTER TABLE devoluciones_nueva RENAME TO devoluciones;
CREATE INDEX IF NOT EXISTS idx_devoluciones_venta ON devoluciones(venta_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_turno ON devoluciones(turno_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_usuario_id ON devoluciones(usuario_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_cliente_id ON devoluciones(cliente_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_medio_pago ON devoluciones(medio_pago_codigo);
