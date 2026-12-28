# Esquema de Base de Datos SQLite (WAL)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

- **Tablas totales**: 49
- **Índices explícitos**: 21
- **Migraciones**: `001_esquema_inicial.sql`, `002_seguridad_y_sesiones.sql`, `003_catalogo_precios_historial.sql`, `004_impresion_y_respaldos.sql`, `005_arca_y_cobros_digitales.sql`

## Tablas

### `schema_migrations`
- Origen: `001_esquema_inicial.sql`
- Columnas: `version` (INTEGER), `nombre` (TEXT), `aplicada_en` (TEXT)

### `perfil_comercio`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre_comercio` (TEXT), `subtitulo` (TEXT), `rubro_activo` (TEXT), `cuit` (TEXT), `condicion_iva` (TEXT), `direccion` (TEXT), `telefono` (TEXT), `contacto` (TEXT), `encabezado_ticket` (TEXT), `pie_ticket` (TEXT), `ancho_ticket` (TEXT), `moneda_simbolo` (TEXT), `tema` (TEXT), `mod_variantes` (INTEGER), `mod_balanzas_ean13` (INTEGER), `mod_lotes_vencimientos` (INTEGER), `mod_series_garantia` (INTEGER), `mod_listas_precios` (INTEGER), `mod_combos_promos` (INTEGER), `mod_cuentas_corrientes` (INTEGER), `mod_arca_fiscal` (INTEGER), `actualizado_en` (TEXT)

### `configuracion`
- Origen: `001_esquema_inicial.sql`
- Columnas: `clave` (TEXT), `valor` (TEXT), `descripcion` (TEXT), `actualizado_en` (TEXT)

### `alicuotas_iva`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `codigo_arca` (INTEGER), `nombre` (TEXT), `tasa_bps` (INTEGER), `predeterminada` (INTEGER), `activa` (INTEGER)

### `unidades_medida`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `codigo` (TEXT), `nombre` (TEXT), `permite_decimales` (INTEGER), `paso_milli` (INTEGER), `accesos_rapidos_json` (TEXT), `activa` (INTEGER)

### `medios_pago`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `codigo` (TEXT), `nombre` (TEXT), `tipo` (TEXT), `ajuste_bps` (INTEGER), `impacta_caja_fisica` (INTEGER), `requiere_cliente` (INTEGER), `permite_cuotas` (INTEGER), `cuotas_csv` (TEXT), `orden` (INTEGER), `activo` (INTEGER)

### `denominaciones_efectivo`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `valor_centavos` (INTEGER), `etiqueta` (TEXT), `orden` (INTEGER), `activa` (INTEGER)

### `roles`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `codigo` (TEXT), `nombre` (TEXT), `descripcion` (TEXT), `sistema` (INTEGER)

### `rol_permisos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `rol_id` (INTEGER), `permiso` (TEXT)

### `usuarios`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `rol_id` (INTEGER), `pin_hash` (TEXT), `activo` (INTEGER), `creado_en` (TEXT)

### `sesiones`
- Origen: `001_esquema_inicial.sql`
- Columnas: `token_hash` (TEXT), `usuario_id` (INTEGER), `creada_en` (TEXT), `expira_en` (TEXT)

### `intentos_login`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `usuario_nombre` (TEXT), `exitoso` (INTEGER), `fecha` (TEXT)

### `categorias`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `color` (TEXT), `orden` (INTEGER), `activa` (INTEGER)

### `listas_precios`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `codigo` (TEXT), `nombre` (TEXT), `ajuste_bps` (INTEGER), `predeterminada` (INTEGER), `activa` (INTEGER)

### `proveedores`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `cuit` (TEXT), `telefono` (TEXT), `email` (TEXT), `direccion` (TEXT), `nota` (TEXT), `saldo_centavos` (INTEGER), `activo` (INTEGER)

### `productos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `sku` (TEXT), `nombre` (TEXT), `variante` (TEXT), `marca` (TEXT), `ubicacion` (TEXT), `categoria_id` (INTEGER), `proveedor_id` (INTEGER), `unidad_id` (INTEGER), `alicuota_iva_id` (INTEGER), `costo_centavos` (INTEGER), `precio_centavos` (INTEGER), `stock_milli` (INTEGER), `stock_min_milli` (INTEGER), `stock_obj_milli` (INTEGER), `controla_stock` (INTEGER), `es_pesable` (INTEGER), `es_combo` (INTEGER), `favorito` (INTEGER), `activo` (INTEGER), `actualizado_en` (TEXT)

### `producto_codigos_barras`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `producto_id` (INTEGER), `codigo` (TEXT), `es_principal` (INTEGER), `cantidad_bulto_milli` (INTEGER)

### `producto_precios_lista`
- Origen: `001_esquema_inicial.sql`
- Columnas: `producto_id` (INTEGER), `lista_id` (INTEGER), `precio_centavos` (INTEGER)

### `producto_variantes`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `producto_id` (INTEGER), `atributos_json` (TEXT), `sku_variante` (TEXT), `stock_milli` (INTEGER), `precio_extra_centavos` (INTEGER), `activa` (INTEGER)

### `producto_lotes`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `producto_id` (INTEGER), `lote` (TEXT), `vence_el` (TEXT), `cantidad_milli` (INTEGER)

### `combo_componentes`
- Origen: `001_esquema_inicial.sql`
- Columnas: `combo_producto_id` (INTEGER), `componente_producto_id` (INTEGER), `cantidad_milli` (INTEGER)

### `promociones`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `tipo` (TEXT), `reglas_json` (TEXT), `desde` (TEXT), `hasta` (TEXT), `activa` (INTEGER)

### `productos_fts`
- Origen: `001_esquema_inicial.sql`
- Columnas: `sku` (VIRTUAL), `nombre` (VIRTUAL), `variante` (VIRTUAL), `marca` (VIRTUAL)

### `clientes`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `documento` (TEXT), `condicion_iva` (TEXT), `telefono` (TEXT), `email` (TEXT), `direccion` (TEXT), `nota` (TEXT), `lista_precio_id` (INTEGER), `descuento_bps` (INTEGER), `saldo_centavos` (INTEGER), `limite_centavos` (INTEGER), `activo` (INTEGER)

### `cliente_movimientos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `cliente_id` (INTEGER), `fecha` (TEXT), `tipo` (TEXT), `referencia_id` (INTEGER), `monto_centavos` (INTEGER), `medio_pago_codigo` (TEXT), `nota` (TEXT)

### `cajas`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `nombre` (TEXT), `punto_venta_arca` (INTEGER), `activa` (INTEGER)

### `turnos_caja`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `caja_id` (INTEGER), `usuario_id` (INTEGER), `abierto_en` (TEXT), `cerrado_en` (TEXT), `fondo_inicial_centavos` (INTEGER), `esperado_centavos` (INTEGER), `contado_centavos` (INTEGER), `diferencia_centavos` (INTEGER), `arqueo_denominaciones_json` (TEXT), `snapshot_json` (TEXT), `nota_apertura` (TEXT), `nota_cierre` (TEXT), `abierto` (INTEGER)

### `movimientos_caja`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `turno_id` (INTEGER), `fecha` (TEXT), `tipo` (TEXT), `concepto` (TEXT), `monto_centavos` (INTEGER), `referencia_tipo` (TEXT), `referencia_id` (INTEGER), `anulado` (INTEGER)

### `ventas`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `turno_id` (INTEGER), `usuario_id` (INTEGER), `vendedor_nombre` (TEXT), `cliente_id` (INTEGER), `cliente_nombre` (TEXT), `lista_precio_id` (INTEGER), `subtotal_centavos` (INTEGER), `descuento_bps` (INTEGER), `descuento_centavos` (INTEGER), `ajuste_pago_etiqueta` (TEXT), `ajuste_pago_centavos` (INTEGER), `redondeo_centavos` (INTEGER), `iva_centavos` (INTEGER), `total_centavos` (INTEGER), `costo_total_centavos` (INTEGER), `abonado_centavos` (INTEGER), `vuelto_centavos` (INTEGER), `nota` (TEXT), `anulada` (INTEGER), `anulada_en` (TEXT)

### `venta_items`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `venta_id` (INTEGER), `producto_id` (INTEGER), `sku` (TEXT), `nombre` (TEXT), `variante` (TEXT), `unidad` (TEXT), `cantidad_milli` (INTEGER), `precio_unit_centavos` (INTEGER), `costo_unit_centavos` (INTEGER), `alicuota_iva_bps` (INTEGER), `total_linea_centavos` (INTEGER), `nota` (TEXT)

### `venta_pagos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `venta_id` (INTEGER), `medio_pago_codigo` (TEXT), `monto_centavos` (INTEGER), `cuotas` (INTEGER), `referencia` (TEXT)

### `devoluciones`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `venta_id` (INTEGER), `turno_id` (INTEGER), `usuario_id` (INTEGER), `cliente_id` (INTEGER), `medio_pago_codigo` (TEXT), `reembolso_centavos` (INTEGER), `costo_centavos` (INTEGER), `iva_centavos` (INTEGER), `repone_stock` (INTEGER), `motivo` (TEXT)

### `devolucion_items`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `devolucion_id` (INTEGER), `venta_item_id` (INTEGER), `producto_id` (INTEGER), `sku` (TEXT), `nombre` (TEXT), `cantidad_milli` (INTEGER), `monto_centavos` (INTEGER), `costo_centavos` (INTEGER)

### `presupuestos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `valido_dias` (INTEGER), `vendedor_nombre` (TEXT), `cliente_id` (INTEGER), `cliente_nombre` (TEXT), `subtotal_centavos` (INTEGER), `descuento_bps` (INTEGER), `descuento_centavos` (INTEGER), `total_centavos` (INTEGER), `estado` (TEXT), `venta_id_convertida` (INTEGER), `nota` (TEXT)

### `presupuesto_items`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `presupuesto_id` (INTEGER), `producto_id` (INTEGER), `sku` (TEXT), `nombre` (TEXT), `variante` (TEXT), `unidad` (TEXT), `cantidad_milli` (INTEGER), `precio_unit_centavos` (INTEGER), `costo_unit_centavos` (INTEGER), `total_linea_centavos` (INTEGER)

### `compras`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `proveedor_id` (INTEGER), `proveedor_nombre` (TEXT), `nro_comprobante` (TEXT), `total_centavos` (INTEGER), `pagado_de_caja` (INTEGER), `nota` (TEXT)

### `compra_items`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `compra_id` (INTEGER), `producto_id` (INTEGER), `sku` (TEXT), `nombre` (TEXT), `cantidad_milli` (INTEGER), `costo_unit_centavos` (INTEGER), `total_centavos` (INTEGER)

### `proveedor_movimientos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `proveedor_id` (INTEGER), `fecha` (TEXT), `tipo` (TEXT), `referencia_id` (INTEGER), `monto_centavos` (INTEGER), `nota` (TEXT)

### `movimientos_stock`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `producto_id` (INTEGER), `sku` (TEXT), `producto_nombre` (TEXT), `tipo` (TEXT), `delta_milli` (INTEGER), `stock_resultante_milli` (INTEGER), `motivo` (TEXT), `referencia_id` (INTEGER), `usuario_id` (INTEGER)

### `carritos_activos`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `clave_sesion` (TEXT), `etiqueta` (TEXT), `estado_json` (TEXT), `es_espera` (INTEGER), `actualizado_en` (TEXT)

### `cola_arca`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `venta_id` (INTEGER), `devolucion_id` (INTEGER), `tipo_comprobante` (INTEGER), `punto_venta` (INTEGER), `numero_comprobante` (INTEGER), `estado` (TEXT), `cae` (TEXT), `cae_vencimiento` (TEXT), `qr_payload` (TEXT), `payload_json` (TEXT), `error_ultimo` (TEXT), `intentos` (INTEGER), `creado_en` (TEXT), `actualizado_en` (TEXT)

### `auditoria`
- Origen: `001_esquema_inicial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `usuario_id` (INTEGER), `usuario_nombre` (TEXT), `rol_codigo` (TEXT), `accion` (TEXT), `detalle` (TEXT)

### `historial_precios`
- Origen: `003_catalogo_precios_historial.sql`
- Columnas: `id` (INTEGER), `fecha` (TEXT), `producto_id` (INTEGER), `sku` (TEXT), `producto_nombre` (TEXT), `campo` (TEXT), `valor_anterior_centavos` (INTEGER), `valor_nuevo_centavos` (INTEGER), `origen` (TEXT), `motivo` (TEXT), `usuario_id` (INTEGER), `usuario_nombre` (TEXT)

### `balanza_config`
- Origen: `003_catalogo_precios_historial.sql`
- Columnas: `id` (INTEGER), `habilitada` (INTEGER), `prefijo_peso` (TEXT), `prefijo_precio` (TEXT), `largo_codigo` (INTEGER), `largo_valor` (INTEGER), `decimales_peso` (INTEGER), `decimales_precio` (INTEGER), `actualizado_en` (TEXT)

### `impresora_config`
- Origen: `004_impresion_y_respaldos.sql`
- Columnas: `id` (INTEGER), `tipo_conexion` (TEXT), `ancho_mm` (INTEGER), `host_tcp` (TEXT), `puerto_tcp` (INTEGER), `nombre_spooler` (TEXT), `abrir_cajon_efectivo` (INTEGER), `cortar_papel` (INTEGER), `copias` (INTEGER), `actualizado_en` (TEXT)

### `respaldo_config`
- Origen: `004_impresion_y_respaldos.sql`
- Columnas: `id` (INTEGER), `automatico_habilitado` (INTEGER), `frecuencia_horas` (INTEGER), `retencion_maxima` (INTEGER), `comprimir_gzip` (INTEGER), `ultimo_respaldo_en` (TEXT), `actualizado_en` (TEXT)

### `arca_config`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas: `id` (INTEGER), `habilitado` (INTEGER), `ambiente` (TEXT), `cuit_emisor` (TEXT), `razon_social` (TEXT), `punto_venta` (INTEGER), `condicion_iva` (TEXT), `inicio_actividades` (TEXT), `ruta_certificado_pem` (TEXT), `ruta_clave_privada_pem` (TEXT), `emitir_nc_automatica` (INTEGER), `actualizado_en` (TEXT)

### `arca_tokens_ta`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas: `ambiente` (TEXT), `token` (TEXT), `sign` (TEXT), `generado_en` (TEXT), `expira_en` (TEXT)

### `cobro_digital_config`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas: `id` (INTEGER), `qr_habilitado` (INTEGER), `proveedor` (TEXT), `alias_cbu` (TEXT), `nombre_comercio_qr` (TEXT), `ciudad_qr` (TEXT), `mp_habilitado` (INTEGER), `mp_pos_external_id` (TEXT), `mp_user_id` (TEXT), `actualizado_en` (TEXT)

## Índices

| Índice | Tabla | Columnas |
| --- | --- | --- |
| `idx_productos_cat` | `productos` | `categoria_id` |
| `idx_productos_prov` | `productos` | `proveedor_id` |
| `idx_productos_activo` | `productos` | `activo, favorito` |
| `idx_codigos_producto` | `producto_codigos_barras` | `producto_id` |
| `idx_ventas_fecha` | `ventas` | `fecha` |
| `idx_ventas_turno` | `ventas` | `turno_id` |
| `idx_ventas_cliente` | `ventas` | `cliente_id` |
| `idx_venta_items_venta` | `venta_items` | `venta_id` |
| `idx_venta_pagos_venta` | `venta_pagos` | `venta_id` |
| `idx_devoluciones_venta` | `devoluciones` | `venta_id` |
| `idx_devoluciones_turno` | `devoluciones` | `turno_id` |
| `idx_mov_caja_turno` | `movimientos_caja` | `turno_id` |
| `idx_mov_stock_producto` | `movimientos_stock` | `producto_id, fecha` |
| `idx_cliente_mov_cliente` | `cliente_movimientos` | `cliente_id, fecha` |
| `idx_cola_arca_estado` | `cola_arca` | `estado` |
| `idx_auditoria_fecha` | `auditoria` | `fecha` |
| `idx_sesiones_usuario` | `sesiones` | `usuario_id, revocada` |
| `idx_intentos_login_usuario_fecha` | `intentos_login` | `usuario_nombre, fecha` |
| `idx_auditoria_accion` | `auditoria` | `accion, fecha` |
| `idx_historial_precios_prod` | `historial_precios` | `producto_id, fecha` |
| `idx_historial_precios_fecha` | `historial_precios` | `fecha` |
