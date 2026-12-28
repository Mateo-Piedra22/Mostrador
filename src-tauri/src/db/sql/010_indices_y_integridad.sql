-- Migración 010: índices para las 38 claves foráneas sin índice líder (BED-025)
-- y tabla de trazabilidad exacta de lotes FEFO descontados por venta (BED-012).

CREATE INDEX IF NOT EXISTS idx_usuarios_rol_id ON usuarios(rol_id);
CREATE INDEX IF NOT EXISTS idx_productos_unidad_id ON productos(unidad_id);
CREATE INDEX IF NOT EXISTS idx_productos_alicuota_iva_id ON productos(alicuota_iva_id);
CREATE INDEX IF NOT EXISTS idx_producto_precios_lista_lista_id ON producto_precios_lista(lista_id);
CREATE INDEX IF NOT EXISTS idx_producto_variantes_producto_id ON producto_variantes(producto_id);
CREATE INDEX IF NOT EXISTS idx_producto_lotes_producto_id ON producto_lotes(producto_id);
CREATE INDEX IF NOT EXISTS idx_combo_componentes_comp_prod_id ON combo_componentes(componente_producto_id);
CREATE INDEX IF NOT EXISTS idx_clientes_lista_precio_id ON clientes(lista_precio_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_caja_id ON turnos_caja(caja_id);
CREATE INDEX IF NOT EXISTS idx_turnos_caja_usuario_id ON turnos_caja(usuario_id);
CREATE INDEX IF NOT EXISTS idx_ventas_usuario_id ON ventas(usuario_id);
CREATE INDEX IF NOT EXISTS idx_ventas_lista_precio_id ON ventas(lista_precio_id);
CREATE INDEX IF NOT EXISTS idx_venta_items_producto_id ON venta_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_usuario_id ON devoluciones(usuario_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_cliente_id ON devoluciones(cliente_id);
CREATE INDEX IF NOT EXISTS idx_devolucion_items_devolucion_id ON devolucion_items(devolucion_id);
CREATE INDEX IF NOT EXISTS idx_devolucion_items_venta_item_id ON devolucion_items(venta_item_id);
CREATE INDEX IF NOT EXISTS idx_devolucion_items_producto_id ON devolucion_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_presupuestos_cliente_id ON presupuestos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_presupuestos_venta_id_conv ON presupuestos(venta_id_convertida);
CREATE INDEX IF NOT EXISTS idx_presupuesto_items_presupuesto_id ON presupuesto_items(presupuesto_id);
CREATE INDEX IF NOT EXISTS idx_presupuesto_items_producto_id ON presupuesto_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_compras_proveedor_id ON compras(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_compra_items_compra_id ON compra_items(compra_id);
CREATE INDEX IF NOT EXISTS idx_compra_items_producto_id ON compra_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_proveedor_movimientos_prov_id ON proveedor_movimientos(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_stock_usuario_id ON movimientos_stock(usuario_id);
CREATE INDEX IF NOT EXISTS idx_cola_arca_venta_id ON cola_arca(venta_id);
CREATE INDEX IF NOT EXISTS idx_cola_arca_devolucion_id ON cola_arca(devolucion_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_usuario_id ON auditoria(usuario_id);
CREATE INDEX IF NOT EXISTS idx_historial_precios_usuario_id ON historial_precios(usuario_id);
CREATE INDEX IF NOT EXISTS idx_autorizaciones_sup_cajero_id ON autorizaciones_supervisor(cajero_usuario_id);
CREATE INDEX IF NOT EXISTS idx_autorizaciones_sup_supervisor_id ON autorizaciones_supervisor(supervisor_usuario_id);
CREATE INDEX IF NOT EXISTS idx_compras_usuario_id ON compras(usuario_id);
CREATE INDEX IF NOT EXISTS idx_venta_items_variante_id ON venta_items(variante_id);
CREATE INDEX IF NOT EXISTS idx_producto_series_variante_id ON producto_series(variante_id);
CREATE INDEX IF NOT EXISTS idx_producto_series_venta_id ON producto_series(venta_id);
CREATE INDEX IF NOT EXISTS idx_cobros_digitales_venta_id ON cobros_digitales(venta_id);

CREATE TABLE IF NOT EXISTS venta_item_lotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    lote_id INTEGER NOT NULL,
    cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (lote_id) REFERENCES producto_lotes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_venta_id ON venta_item_lotes(venta_id);
CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_producto_id ON venta_item_lotes(producto_id);
CREATE INDEX IF NOT EXISTS idx_venta_item_lotes_lote_id ON venta_item_lotes(lote_id);
