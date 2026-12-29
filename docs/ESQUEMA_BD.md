# Esquema de Base de Datos SQLite (WAL)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

- **Tablas totales**: 59
- **Columnas totales (incluye `ALTER TABLE`)**: 549
- **Constraints de tabla / FTS5**: 68
- **Claves foráneas declaradas**: 70 (**0 sin índice líder**)
- **Índices explícitos**: 84 (1 `UNIQUE`)
- **Triggers**: 3
- **Migraciones**: `001_esquema_inicial.sql`, `002_seguridad_y_sesiones.sql`, `003_catalogo_precios_historial.sql`, `004_impresion_y_respaldos.sql`, `005_arca_y_cobros_digitales.sql`, `006_integridad_y_ley25326.sql`, `007_perfil_imagenes_sku_series.sql`, `008_arca_y_mercadopago_real.sql`, `009_escaner_movil.sql`, `010_indices_y_integridad.sql`, `011_integridad_idempotencia.sql`, `012_preferencias_ui.sql`, `013_integridad_operativa.sql`, `014_alertas_descartadas.sql`, `015_usuario_preferencias.sql`, `016_snapshot_y_fks.sql`, `017_integridad_restricciones.sql`, `018_vinculos_items_series.sql`

## Tablas

### `schema_migrations`
- Origen: `001_esquema_inicial.sql`
- Columnas (3): `version` (INTEGER) — `PRIMARY KEY`; `nombre` (TEXT) — `NOT NULL`; `aplicada_en` (TEXT) — `NOT NULL`

### `perfil_comercio`
- Origen: `001_esquema_inicial.sql`
- Columnas (45): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `nombre_comercio` (TEXT) — `NOT NULL DEFAULT 'Mostrador'`; `subtitulo` (TEXT) — `NOT NULL DEFAULT 'ArgenPOS Lite'`; `rubro_activo` (TEXT) — `NOT NULL DEFAULT 'general'`; `cuit` (TEXT) — `NOT NULL DEFAULT ''`; `condicion_iva` (TEXT) — `NOT NULL DEFAULT 'monotributo'`; `direccion` (TEXT) — `NOT NULL DEFAULT ''`; `telefono` (TEXT) — `NOT NULL DEFAULT ''`; `contacto` (TEXT) — `NOT NULL DEFAULT ''`; `encabezado_ticket` (TEXT) — `NOT NULL DEFAULT 'Comprobante interno no fiscal'`; `pie_ticket` (TEXT) — `NOT NULL DEFAULT 'Gracias por su compra'`; `ancho_ticket` (TEXT) — `NOT NULL DEFAULT '80mm'`; `moneda_simbolo` (TEXT) — `NOT NULL DEFAULT '$'`; `tema` (TEXT) — `NOT NULL DEFAULT 'papel'`; `mod_variantes` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_balanzas_ean13` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_lotes_vencimientos` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_series_garantia` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_listas_precios` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_combos_promos` (INTEGER) — `NOT NULL DEFAULT 0`; `mod_cuentas_corrientes` (INTEGER) — `NOT NULL DEFAULT 1`; `mod_arca_fiscal` (INTEGER) — `NOT NULL DEFAULT 0`; `actualizado_en` (TEXT) — `NOT NULL`; `razon_social` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `ingresos_brutos` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `inicio_actividades` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `email` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `politica_cambio` (TEXT) — `NOT NULL DEFAULT 'Cambios dentro de los 30 días presentando este comprobante.'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `formato_sku_modo` (TEXT) — `NOT NULL DEFAULT 'secuencial'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `formato_sku_prefijo` (TEXT) — `NOT NULL DEFAULT 'PROD'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `formato_sku_separador` (TEXT) — `NOT NULL DEFAULT '-'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `formato_sku_ancho` (INTEGER) — `NOT NULL DEFAULT 4` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `formato_sku_plantilla` (TEXT) — `NOT NULL DEFAULT '{CAT:3}-{NOM:3}-{NUM}'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `sku_inmutable_impreso` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `sku_secuencia` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `redondeo_comercial_centavos` (INTEGER) — `NOT NULL DEFAULT 1000` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `impresion_automatica` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `abrir_cajon_efectivo` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `copias_ticket` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `copias_a4` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `alerta_suba_costo_bps` (INTEGER) — `NOT NULL DEFAULT 1500` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `codepage_escpos` (INTEGER) — `NOT NULL DEFAULT 19` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `preferencias_json` (TEXT) — `NOT NULL DEFAULT '{}'` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `onboarding_completado` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `tema_guardado_en` (TEXT) *(agregada en `migraciones.rs`)*

### `configuracion`
- Origen: `001_esquema_inicial.sql`
- Columnas (4): `clave` (TEXT) — `PRIMARY KEY`; `valor` (TEXT) — `NOT NULL`; `descripcion` (TEXT) — `NOT NULL DEFAULT ''`; `actualizado_en` (TEXT) — `NOT NULL`

### `alicuotas_iva`
- Origen: `001_esquema_inicial.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `codigo_arca` (INTEGER) — `NOT NULL UNIQUE`; `nombre` (TEXT) — `NOT NULL`; `tasa_bps` (INTEGER) — `NOT NULL CHECK (tasa_bps >= 0 AND tasa_bps <= 10000)`; `predeterminada` (INTEGER) — `NOT NULL DEFAULT 0`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `unidades_medida`
- Origen: `001_esquema_inicial.sql`
- Columnas (7): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `codigo` (TEXT) — `NOT NULL UNIQUE`; `nombre` (TEXT) — `NOT NULL`; `permite_decimales` (INTEGER) — `NOT NULL DEFAULT 0`; `paso_milli` (INTEGER) — `NOT NULL DEFAULT 1000 CHECK (paso_milli > 0)`; `accesos_rapidos_json` (TEXT) — `NOT NULL DEFAULT '[]'`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `medios_pago`
- Origen: `001_esquema_inicial.sql`
- Columnas (11): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `codigo` (TEXT) — `NOT NULL UNIQUE`; `nombre` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `ajuste_bps` (INTEGER) — `NOT NULL DEFAULT 0`; `impacta_caja_fisica` (INTEGER) — `NOT NULL DEFAULT 0`; `requiere_cliente` (INTEGER) — `NOT NULL DEFAULT 0`; `permite_cuotas` (INTEGER) — `NOT NULL DEFAULT 0`; `cuotas_csv` (TEXT) — `NOT NULL DEFAULT '1'`; `orden` (INTEGER) — `NOT NULL DEFAULT 0`; `activo` (INTEGER) — `NOT NULL DEFAULT 1`

### `denominaciones_efectivo`
- Origen: `001_esquema_inicial.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `valor_centavos` (INTEGER) — `NOT NULL UNIQUE CHECK (valor_centavos > 0)`; `etiqueta` (TEXT) — `NOT NULL`; `orden` (INTEGER) — `NOT NULL DEFAULT 0`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `roles`
- Origen: `001_esquema_inicial.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `codigo` (TEXT) — `NOT NULL UNIQUE`; `nombre` (TEXT) — `NOT NULL`; `descripcion` (TEXT) — `NOT NULL DEFAULT ''`; `sistema` (INTEGER) — `NOT NULL DEFAULT 0`

### `rol_permisos`
- Origen: `001_esquema_inicial.sql`
- Columnas (2): `rol_id` (INTEGER) — `NOT NULL`; `permiso` (TEXT) — `NOT NULL`
- Constraints: `PRIMARY KEY (rol_id, permiso)`; `FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE CASCADE`

### `usuarios`
- Origen: `001_esquema_inicial.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `rol_id` (INTEGER) — `NOT NULL`; `pin_hash` (TEXT) — `NOT NULL DEFAULT ''`; `activo` (INTEGER) — `NOT NULL DEFAULT 1`; `creado_en` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (rol_id) REFERENCES roles(id)`

### `sesiones`
- Origen: `001_esquema_inicial.sql`
- Columnas (6): `token_hash` (TEXT) — `PRIMARY KEY`; `usuario_id` (INTEGER) — `NOT NULL`; `creada_en` (TEXT) — `NOT NULL`; `expira_en` (TEXT) — `NOT NULL`; `revocada` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `002_seguridad_y_sesiones.sql`)*; `ultimo_uso_en` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `002_seguridad_y_sesiones.sql`)*
- Constraints: `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE`

### `intentos_login`
- Origen: `001_esquema_inicial.sql`
- Columnas (4): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `usuario_nombre` (TEXT) — `NOT NULL`; `exitoso` (INTEGER) — `NOT NULL`; `fecha` (TEXT) — `NOT NULL`

### `categorias`
- Origen: `001_esquema_inicial.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `color` (TEXT) — `NOT NULL DEFAULT ''`; `orden` (INTEGER) — `NOT NULL DEFAULT 0`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `listas_precios`
- Origen: `001_esquema_inicial.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `codigo` (TEXT) — `NOT NULL UNIQUE`; `nombre` (TEXT) — `NOT NULL`; `ajuste_bps` (INTEGER) — `NOT NULL DEFAULT 0`; `predeterminada` (INTEGER) — `NOT NULL DEFAULT 0`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `proveedores`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `cuit` (TEXT) — `NOT NULL DEFAULT ''`; `telefono` (TEXT) — `NOT NULL DEFAULT ''`; `email` (TEXT) — `NOT NULL DEFAULT ''`; `direccion` (TEXT) — `NOT NULL DEFAULT ''`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `saldo_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `activo` (INTEGER) — `NOT NULL DEFAULT 1`

### `productos`
- Origen: `001_esquema_inicial.sql`
- Columnas (23): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `sku` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `nombre` (TEXT) — `NOT NULL`; `variante` (TEXT) — `NOT NULL DEFAULT ''`; `marca` (TEXT) — `NOT NULL DEFAULT ''`; `ubicacion` (TEXT) — `NOT NULL DEFAULT ''`; `categoria_id` (INTEGER); `proveedor_id` (INTEGER); `unidad_id` (INTEGER); `alicuota_iva_id` (INTEGER); `costo_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `precio_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `stock_milli` (INTEGER) — `NOT NULL DEFAULT 0`; `stock_min_milli` (INTEGER) — `NOT NULL DEFAULT 0`; `stock_obj_milli` (INTEGER) — `NOT NULL DEFAULT 0`; `controla_stock` (INTEGER) — `NOT NULL DEFAULT 1`; `es_pesable` (INTEGER) — `NOT NULL DEFAULT 0`; `es_combo` (INTEGER) — `NOT NULL DEFAULT 0`; `favorito` (INTEGER) — `NOT NULL DEFAULT 0`; `activo` (INTEGER) — `NOT NULL DEFAULT 1`; `actualizado_en` (TEXT) — `NOT NULL`; `imagen_hash` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `imagen_alt` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*
- Constraints: `FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL`; `FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE SET NULL`; `FOREIGN KEY (unidad_id) REFERENCES unidades_medida(id) ON DELETE SET NULL`; `FOREIGN KEY (alicuota_iva_id) REFERENCES alicuotas_iva(id) ON DELETE SET NULL`

### `producto_codigos_barras`
- Origen: `001_esquema_inicial.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `producto_id` (INTEGER) — `NOT NULL`; `codigo` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `es_principal` (INTEGER) — `NOT NULL DEFAULT 0`; `cantidad_bulto_milli` (INTEGER) — `NOT NULL DEFAULT 1000`
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`

### `producto_precios_lista`
- Origen: `001_esquema_inicial.sql`
- Columnas (3): `producto_id` (INTEGER) — `NOT NULL`; `lista_id` (INTEGER) — `NOT NULL`; `precio_centavos` (INTEGER) — `NOT NULL`
- Constraints: `PRIMARY KEY (producto_id, lista_id)`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`; `FOREIGN KEY (lista_id) REFERENCES listas_precios(id) ON DELETE CASCADE`

### `producto_variantes`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `producto_id` (INTEGER) — `NOT NULL`; `atributos_json` (TEXT) — `NOT NULL`; `sku_variante` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `stock_milli` (INTEGER) — `NOT NULL DEFAULT 0`; `precio_extra_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`; `imagen_hash` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `imagen_alt` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`

### `producto_lotes`
- Origen: `001_esquema_inicial.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `producto_id` (INTEGER) — `NOT NULL`; `lote` (TEXT) — `NOT NULL`; `vence_el` (TEXT) — `NOT NULL`; `cantidad_milli` (INTEGER) — `NOT NULL DEFAULT 0`
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE`

### `combo_componentes`
- Origen: `001_esquema_inicial.sql`
- Columnas (3): `combo_producto_id` (INTEGER) — `NOT NULL`; `componente_producto_id` (INTEGER) — `NOT NULL`; `cantidad_milli` (INTEGER) — `NOT NULL CHECK (cantidad_milli > 0)`
- Constraints: `PRIMARY KEY (combo_producto_id, componente_producto_id)`; `FOREIGN KEY (combo_producto_id) REFERENCES productos(id) ON DELETE CASCADE`; `FOREIGN KEY (componente_producto_id) REFERENCES productos(id) ON DELETE RESTRICT`

### `promociones`
- Origen: `001_esquema_inicial.sql`
- Columnas (7): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `reglas_json` (TEXT) — `NOT NULL`; `desde` (TEXT) — `NOT NULL DEFAULT ''`; `hasta` (TEXT) — `NOT NULL DEFAULT ''`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `productos_fts` *(virtual FTS5)*
- Origen: `001_esquema_inicial.sql`
- Columnas (4): `sku` (VIRTUAL); `nombre` (VIRTUAL); `variante` (VIRTUAL); `marca` (VIRTUAL)
- Constraints: `content='productos'`; `content_rowid='id'`

### `clientes`
- Origen: `001_esquema_inicial.sql`
- Columnas (14): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL`; `documento` (TEXT) — `NOT NULL DEFAULT ''`; `condicion_iva` (TEXT) — `NOT NULL DEFAULT 'consumidor_final'`; `telefono` (TEXT) — `NOT NULL DEFAULT ''`; `email` (TEXT) — `NOT NULL DEFAULT ''`; `direccion` (TEXT) — `NOT NULL DEFAULT ''`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `lista_precio_id` (INTEGER); `descuento_bps` (INTEGER) — `NOT NULL DEFAULT 0`; `saldo_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `limite_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `activo` (INTEGER) — `NOT NULL DEFAULT 1`; `anonimizado` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `006_integridad_y_ley25326.sql`)*
- Constraints: `FOREIGN KEY (lista_precio_id) REFERENCES listas_precios(id) ON DELETE SET NULL`

### `cajas`
- Origen: `001_esquema_inicial.sql`
- Columnas (4): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `nombre` (TEXT) — `NOT NULL UNIQUE`; `punto_venta_arca` (INTEGER) — `NOT NULL DEFAULT 1`; `activa` (INTEGER) — `NOT NULL DEFAULT 1`

### `turnos_caja`
- Origen: `001_esquema_inicial.sql`
- Columnas (14): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `caja_id` (INTEGER) — `NOT NULL`; `usuario_id` (INTEGER); `abierto_en` (TEXT) — `NOT NULL`; `cerrado_en` (TEXT); `fondo_inicial_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `esperado_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `contado_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `diferencia_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `arqueo_denominaciones_json` (TEXT) — `NOT NULL DEFAULT '{}'`; `snapshot_json` (TEXT); `nota_apertura` (TEXT) — `NOT NULL DEFAULT ''`; `nota_cierre` (TEXT) — `NOT NULL DEFAULT ''`; `abierto` (INTEGER) — `NOT NULL DEFAULT 1`
- Constraints: `FOREIGN KEY (caja_id) REFERENCES cajas(id)`; `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`

### `movimientos_caja`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `turno_id` (INTEGER) — `NOT NULL`; `fecha` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `concepto` (TEXT) — `NOT NULL`; `monto_centavos` (INTEGER) — `NOT NULL`; `referencia_tipo` (TEXT) — `NOT NULL DEFAULT ''`; `referencia_id` (INTEGER); `anulado` (INTEGER) — `NOT NULL DEFAULT 0`
- Constraints: `FOREIGN KEY (turno_id) REFERENCES turnos_caja(id)`

### `ventas`
- Origen: `001_esquema_inicial.sql`
- Columnas (22): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `turno_id` (INTEGER); `usuario_id` (INTEGER); `vendedor_nombre` (TEXT) — `NOT NULL DEFAULT 'Mostrador'`; `cliente_id` (INTEGER); `cliente_nombre` (TEXT) — `NOT NULL DEFAULT 'Consumidor final'`; `lista_precio_id` (INTEGER); `subtotal_centavos` (INTEGER) — `NOT NULL`; `descuento_bps` (INTEGER) — `NOT NULL DEFAULT 0`; `descuento_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `ajuste_pago_etiqueta` (TEXT) — `NOT NULL DEFAULT ''`; `ajuste_pago_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `redondeo_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `iva_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `total_centavos` (INTEGER) — `NOT NULL`; `costo_total_centavos` (INTEGER) — `NOT NULL`; `abonado_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `vuelto_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `anulada` (INTEGER) — `NOT NULL DEFAULT 0`; `anulada_en` (TEXT)
- Constraints: `FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL`; `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`; `FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL`; `FOREIGN KEY (lista_precio_id) REFERENCES listas_precios(id) ON DELETE SET NULL`

### `venta_items`
- Origen: `001_esquema_inicial.sql`
- Columnas (16): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `venta_id` (INTEGER) — `NOT NULL`; `producto_id` (INTEGER); `sku` (TEXT) — `NOT NULL`; `nombre` (TEXT) — `NOT NULL`; `variante` (TEXT) — `NOT NULL DEFAULT ''`; `unidad` (TEXT) — `NOT NULL DEFAULT 'u.'`; `cantidad_milli` (INTEGER) — `NOT NULL`; `precio_unit_centavos` (INTEGER) — `NOT NULL`; `costo_unit_centavos` (INTEGER) — `NOT NULL`; `alicuota_iva_bps` (INTEGER) — `NOT NULL DEFAULT 2100`; `total_linea_centavos` (INTEGER) — `NOT NULL`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `variante_id` (INTEGER) — `REFERENCES producto_variantes(id) ON DELETE SET NULL` *(agregada en `006_integridad_y_ley25326.sql`)*; `componentes_snapshot_json` (TEXT) *(agregada en `016_snapshot_y_fks.sql`)*; `serie_id` (INTEGER) — `REFERENCES producto_series(id) ON DELETE SET NULL` *(agregada en `018_vinculos_items_series.sql`)*
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`

### `devolucion_items`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `devolucion_id` (INTEGER) — `NOT NULL`; `venta_item_id` (INTEGER); `producto_id` (INTEGER); `sku` (TEXT) — `NOT NULL`; `nombre` (TEXT) — `NOT NULL`; `cantidad_milli` (INTEGER) — `NOT NULL`; `monto_centavos` (INTEGER) — `NOT NULL`; `costo_centavos` (INTEGER) — `NOT NULL`
- Constraints: `FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON DELETE CASCADE`; `FOREIGN KEY (venta_item_id) REFERENCES venta_items(id) ON DELETE SET NULL`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`

### `presupuestos`
- Origen: `001_esquema_inicial.sql`
- Columnas (13): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `valido_dias` (INTEGER) — `NOT NULL DEFAULT 7`; `vendedor_nombre` (TEXT) — `NOT NULL DEFAULT 'Mostrador'`; `cliente_id` (INTEGER); `cliente_nombre` (TEXT) — `NOT NULL DEFAULT 'Consumidor final'`; `subtotal_centavos` (INTEGER) — `NOT NULL`; `descuento_bps` (INTEGER) — `NOT NULL DEFAULT 0`; `descuento_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `total_centavos` (INTEGER) — `NOT NULL`; `estado` (TEXT) — `NOT NULL DEFAULT 'abierto'`; `venta_id_convertida` (INTEGER); `nota` (TEXT) — `NOT NULL DEFAULT ''`
- Constraints: `FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL`; `FOREIGN KEY (venta_id_convertida) REFERENCES ventas(id) ON DELETE SET NULL`

### `presupuesto_items`
- Origen: `001_esquema_inicial.sql`
- Columnas (13): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `presupuesto_id` (INTEGER) — `NOT NULL`; `producto_id` (INTEGER); `sku` (TEXT) — `NOT NULL`; `nombre` (TEXT) — `NOT NULL`; `variante` (TEXT) — `NOT NULL DEFAULT ''`; `unidad` (TEXT) — `NOT NULL DEFAULT 'u.'`; `cantidad_milli` (INTEGER) — `NOT NULL`; `precio_unit_centavos` (INTEGER) — `NOT NULL`; `costo_unit_centavos` (INTEGER) — `NOT NULL`; `total_linea_centavos` (INTEGER) — `NOT NULL`; `variante_id` (INTEGER) — `REFERENCES producto_variantes(id) ON DELETE SET NULL` *(agregada en `018_vinculos_items_series.sql`)*; `serie_id` (INTEGER) — `REFERENCES producto_series(id) ON DELETE SET NULL` *(agregada en `018_vinculos_items_series.sql`)*
- Constraints: `FOREIGN KEY (presupuesto_id) REFERENCES presupuestos(id) ON DELETE CASCADE`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`

### `compras`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `proveedor_id` (INTEGER); `proveedor_nombre` (TEXT) — `NOT NULL DEFAULT ''`; `nro_comprobante` (TEXT) — `NOT NULL DEFAULT ''`; `total_centavos` (INTEGER) — `NOT NULL`; `pagado_de_caja` (INTEGER) — `NOT NULL DEFAULT 0`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `usuario_id` (INTEGER) — `REFERENCES usuarios(id) ON DELETE SET NULL` *(agregada en `006_integridad_y_ley25326.sql`)*
- Constraints: `FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE SET NULL`

### `compra_items`
- Origen: `001_esquema_inicial.sql`
- Columnas (10): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `compra_id` (INTEGER) — `NOT NULL`; `producto_id` (INTEGER); `sku` (TEXT) — `NOT NULL`; `nombre` (TEXT) — `NOT NULL`; `cantidad_milli` (INTEGER) — `NOT NULL`; `costo_unit_centavos` (INTEGER) — `NOT NULL`; `total_centavos` (INTEGER) — `NOT NULL`; `lote` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `vence_el` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `007_perfil_imagenes_sku_series.sql`)*
- Constraints: `FOREIGN KEY (compra_id) REFERENCES compras(id) ON DELETE CASCADE`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`

### `carritos_activos`
- Origen: `001_esquema_inicial.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `clave_sesion` (TEXT) — `NOT NULL`; `etiqueta` (TEXT) — `NOT NULL DEFAULT ''`; `estado_json` (TEXT) — `NOT NULL`; `es_espera` (INTEGER) — `NOT NULL DEFAULT 0`; `actualizado_en` (TEXT) — `NOT NULL`

### `cola_arca`
- Origen: `001_esquema_inicial.sql`
- Columnas (25): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `venta_id` (INTEGER); `devolucion_id` (INTEGER); `tipo_comprobante` (INTEGER) — `NOT NULL`; `punto_venta` (INTEGER) — `NOT NULL`; `numero_comprobante` (INTEGER); `estado` (TEXT) — `NOT NULL DEFAULT 'pendiente'`; `cae` (TEXT) — `NOT NULL DEFAULT ''`; `cae_vencimiento` (TEXT) — `NOT NULL DEFAULT ''`; `qr_payload` (TEXT) — `NOT NULL DEFAULT ''`; `payload_json` (TEXT) — `NOT NULL`; `error_ultimo` (TEXT) — `NOT NULL DEFAULT ''`; `intentos` (INTEGER) — `NOT NULL DEFAULT 0`; `creado_en` (TEXT) — `NOT NULL`; `actualizado_en` (TEXT) — `NOT NULL`; `proximo_reintento_en` (TEXT) *(agregada en `008_arca_y_mercadopago_real.sql`)*; `condicion_iva_receptor_id` (INTEGER) — `NOT NULL DEFAULT 5` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `doc_tipo` (INTEGER) — `NOT NULL DEFAULT 99` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `doc_nro` (TEXT) — `NOT NULL DEFAULT '0'` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cbte_asoc_tipo` (INTEGER) *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cbte_asoc_pto_vta` (INTEGER) *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cbte_asoc_nro` (INTEGER) *(agregada en `008_arca_y_mercadopago_real.sql`)*; `observaciones_json` (TEXT) — `NOT NULL DEFAULT '[]'` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `proceso_id` (TEXT) *(agregada en `011_integridad_idempotencia.sql`)*; `lease_expira_en` (TEXT) *(agregada en `011_integridad_idempotencia.sql`)*
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL`; `FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON DELETE SET NULL`

### `auditoria`
- Origen: `001_esquema_inicial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `usuario_id` (INTEGER); `usuario_nombre` (TEXT) — `NOT NULL DEFAULT 'sistema'`; `rol_codigo` (TEXT) — `NOT NULL DEFAULT 'sistema'`; `accion` (TEXT) — `NOT NULL`; `detalle` (TEXT) — `NOT NULL`; `entidad` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `002_seguridad_y_sesiones.sql`)*; `entidad_id` (INTEGER) *(agregada en `002_seguridad_y_sesiones.sql`)*
- Constraints: `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`

### `balanza_config`
- Origen: `003_catalogo_precios_historial.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `habilitada` (INTEGER) — `NOT NULL DEFAULT 1`; `prefijo_peso` (TEXT) — `NOT NULL DEFAULT '20'`; `prefijo_precio` (TEXT) — `NOT NULL DEFAULT '21'`; `largo_codigo` (INTEGER) — `NOT NULL DEFAULT 5 CHECK (largo_codigo BETWEEN 3 AND 7)`; `largo_valor` (INTEGER) — `NOT NULL DEFAULT 5 CHECK (largo_valor BETWEEN 3 AND 7)`; `decimales_peso` (INTEGER) — `NOT NULL DEFAULT 3 CHECK (decimales_peso BETWEEN 0 AND 4)`; `decimales_precio` (INTEGER) — `NOT NULL DEFAULT 2 CHECK (decimales_precio BETWEEN 0 AND 3)`; `actualizado_en` (TEXT) — `NOT NULL`

### `impresora_config`
- Origen: `004_impresion_y_respaldos.sql`
- Columnas (10): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `tipo_conexion` (TEXT) — `NOT NULL DEFAULT 'navegador'`; `ancho_mm` (INTEGER) — `NOT NULL DEFAULT 80 CHECK (ancho_mm IN (58, 80))`; `host_tcp` (TEXT) — `NOT NULL DEFAULT ''`; `puerto_tcp` (INTEGER) — `NOT NULL DEFAULT 9100 CHECK (puerto_tcp BETWEEN 1 AND 65535)`; `nombre_spooler` (TEXT) — `NOT NULL DEFAULT ''`; `abrir_cajon_efectivo` (INTEGER) — `NOT NULL DEFAULT 0`; `cortar_papel` (INTEGER) — `NOT NULL DEFAULT 1`; `copias` (INTEGER) — `NOT NULL DEFAULT 1 CHECK (copias BETWEEN 1 AND 5)`; `actualizado_en` (TEXT) — `NOT NULL`

### `respaldo_config`
- Origen: `004_impresion_y_respaldos.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `automatico_habilitado` (INTEGER) — `NOT NULL DEFAULT 1`; `frecuencia_horas` (INTEGER) — `NOT NULL DEFAULT 24 CHECK (frecuencia_horas BETWEEN 1 AND 720)`; `retencion_maxima` (INTEGER) — `NOT NULL DEFAULT 15 CHECK (retencion_maxima BETWEEN 1 AND 200)`; `comprimir_gzip` (INTEGER) — `NOT NULL DEFAULT 1`; `ultimo_respaldo_en` (TEXT) — `NOT NULL DEFAULT ''`; `actualizado_en` (TEXT) — `NOT NULL`; `incluir_imagenes` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*; `respaldar_al_cerrar_turno` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `007_perfil_imagenes_sku_series.sql`)*

### `arca_config`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas (17): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `habilitado` (INTEGER) — `NOT NULL DEFAULT 0`; `ambiente` (TEXT) — `NOT NULL DEFAULT 'homologacion' CHECK (ambiente IN ('homologacion', 'produccion'))`; `cuit_emisor` (TEXT) — `NOT NULL DEFAULT ''`; `razon_social` (TEXT) — `NOT NULL DEFAULT ''`; `punto_venta` (INTEGER) — `NOT NULL DEFAULT 1 CHECK (punto_venta BETWEEN 1 AND 99999)`; `condicion_iva` (TEXT) — `NOT NULL DEFAULT 'monotributo'`; `inicio_actividades` (TEXT) — `NOT NULL DEFAULT ''`; `ruta_certificado_pem` (TEXT) — `NOT NULL DEFAULT ''`; `ruta_clave_privada_pem` (TEXT) — `NOT NULL DEFAULT ''`; `emitir_nc_automatica` (INTEGER) — `NOT NULL DEFAULT 1`; `actualizado_en` (TEXT) — `NOT NULL`; `emision_automatica` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `condicion_iva_emisor` (TEXT) — `NOT NULL DEFAULT 'monotributo'` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `condicion_iva_cache_json` (TEXT) — `NOT NULL DEFAULT '[]'` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cert_vencimiento` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cert_subject` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `008_arca_y_mercadopago_real.sql`)*

### `arca_tokens_ta`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas (5): `ambiente` (TEXT) — `PRIMARY KEY`; `token` (TEXT) — `NOT NULL`; `sign` (TEXT) — `NOT NULL`; `generado_en` (TEXT) — `NOT NULL`; `expira_en` (TEXT) — `NOT NULL`

### `cobro_digital_config`
- Origen: `005_arca_y_cobros_digitales.sql`
- Columnas (16): `id` (INTEGER) — `PRIMARY KEY CHECK (id = 1)`; `qr_habilitado` (INTEGER) — `NOT NULL DEFAULT 0`; `proveedor` (TEXT) — `NOT NULL DEFAULT 'transferencia_3_0'`; `alias_cbu` (TEXT) — `NOT NULL DEFAULT ''`; `nombre_comercio_qr` (TEXT) — `NOT NULL DEFAULT ''`; `ciudad_qr` (TEXT) — `NOT NULL DEFAULT 'Buenos Aires'`; `mp_habilitado` (INTEGER) — `NOT NULL DEFAULT 0`; `mp_pos_external_id` (TEXT) — `NOT NULL DEFAULT ''`; `mp_user_id` (TEXT) — `NOT NULL DEFAULT ''`; `actualizado_en` (TEXT) — `NOT NULL`; `cuit_comercio` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `cbu_cvu` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `mcc` (TEXT) — `NOT NULL DEFAULT '5411'` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `mp_point_device_id` (TEXT) — `NOT NULL DEFAULT ''` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `mp_sandbox` (INTEGER) — `NOT NULL DEFAULT 1` *(agregada en `008_arca_y_mercadopago_real.sql`)*; `mp_token_configurado` (INTEGER) — `NOT NULL DEFAULT 0` *(agregada en `008_arca_y_mercadopago_real.sql`)*

### `importaciones_legacy`
- Origen: `006_integridad_y_ley25326.sql`
- Columnas (4): `hash_sha256` (TEXT) — `PRIMARY KEY`; `schema_origen` (INTEGER) — `NOT NULL`; `resumen_json` (TEXT) — `NOT NULL`; `importada_en` (TEXT) — `NOT NULL`

### `autorizaciones_supervisor`
- Origen: `006_integridad_y_ley25326.sql`
- Columnas (7): `token_hash` (TEXT) — `PRIMARY KEY`; `cajero_usuario_id` (INTEGER) — `NOT NULL`; `supervisor_usuario_id` (INTEGER) — `NOT NULL`; `permiso` (TEXT) — `NOT NULL`; `creada_en` (TEXT) — `NOT NULL`; `expira_en` (TEXT) — `NOT NULL`; `usada` (INTEGER) — `NOT NULL DEFAULT 0`
- Constraints: `FOREIGN KEY (cajero_usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE`; `FOREIGN KEY (supervisor_usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE`

### `cobros_digitales`
- Origen: `008_arca_y_mercadopago_real.sql`
- Columnas (14): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `proveedor` (TEXT) — `NOT NULL`; `external_reference` (TEXT) — `NOT NULL UNIQUE`; `order_id` (TEXT); `venta_id` (INTEGER); `monto_centavos` (INTEGER) — `NOT NULL CHECK (monto_centavos >= 0)`; `estado` (TEXT) — `NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado', 'vencido', 'cancelado'))`; `qr_payload` (TEXT) — `NOT NULL DEFAULT ''`; `raw_estado_json` (TEXT) — `NOT NULL DEFAULT '{}'`; `intentos` (INTEGER) — `NOT NULL DEFAULT 0`; `ultimo_error` (TEXT) — `NOT NULL DEFAULT ''`; `expira_en` (TEXT); `creado_en` (TEXT) — `NOT NULL`; `actualizado_en` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL`

### `conteos_moviles`
- Origen: `009_escaner_movil.sql`
- Columnas (11): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `idempotency_key` (TEXT) — `NOT NULL UNIQUE`; `codigo` (TEXT) — `NOT NULL`; `producto_id` (INTEGER); `sku` (TEXT) — `NOT NULL DEFAULT ''`; `nombre_producto` (TEXT) — `NOT NULL DEFAULT ''`; `cantidad_milli` (INTEGER) — `NOT NULL CHECK (cantidad_milli > 0)`; `dispositivo_nombre` (TEXT) — `NOT NULL DEFAULT ''`; `estado` (TEXT) — `NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aplicado', 'descartado'))`; `creado_en` (TEXT) — `NOT NULL`; `actualizado_en` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL`

### `ventas_idempotencia`
- Origen: `011_integridad_idempotencia.sql`
- Columnas (5): `clave` (TEXT) — `PRIMARY KEY`; `venta_id` (INTEGER) — `NOT NULL REFERENCES ventas(id) ON DELETE CASCADE`; `usuario_id` (INTEGER) — `REFERENCES usuarios(id) ON DELETE SET NULL`; `payload_hash` (TEXT) — `NOT NULL DEFAULT ''`; `creado_en` (TEXT) — `NOT NULL`

### `registro_errores`
- Origen: `013_integridad_operativa.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `origen` (TEXT) — `NOT NULL`; `codigo` (TEXT) — `NOT NULL DEFAULT ''`; `mensaje` (TEXT) — `NOT NULL`; `contexto` (TEXT) — `NOT NULL DEFAULT ''`; `creado_en` (TEXT) — `NOT NULL`

### `alertas_descartadas`
- Origen: `014_alertas_descartadas.sql`
- Columnas (6): `id` (TEXT) — `NOT NULL`; `clave_entidad` (TEXT) — `NOT NULL DEFAULT ''`; `descartada_en` (TEXT) — `NOT NULL`; `descartada_por` (INTEGER); `reaparecer_en` (TEXT); `motivo` (TEXT) — `NOT NULL DEFAULT ''`
- Constraints: `PRIMARY KEY (id, clave_entidad)`; `FOREIGN KEY (descartada_por) REFERENCES usuarios(id) ON DELETE SET NULL`

### `usuario_preferencias`
- Origen: `015_usuario_preferencias.sql`
- Columnas (3): `usuario_id` (INTEGER) — `PRIMARY KEY`; `preferencias_json` (TEXT) — `NOT NULL DEFAULT '{}'`; `actualizado_en` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE`

### `venta_item_lotes`
- Origen: `016_snapshot_y_fks.sql`
- Columnas (5): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `venta_id` (INTEGER) — `NOT NULL`; `producto_id` (INTEGER) — `NOT NULL`; `lote_id` (INTEGER) — `NOT NULL`; `cantidad_milli` (INTEGER) — `NOT NULL CHECK (cantidad_milli > 0)`
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE`; `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT`; `FOREIGN KEY (lote_id) REFERENCES producto_lotes(id) ON DELETE RESTRICT`

### `cliente_movimientos`
- Origen: `016_snapshot_y_fks.sql`
- Columnas (8): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `cliente_id` (INTEGER) — `NOT NULL`; `fecha` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `referencia_id` (INTEGER); `monto_centavos` (INTEGER) — `NOT NULL`; `medio_pago_codigo` (TEXT) — `NOT NULL DEFAULT ''`; `nota` (TEXT) — `NOT NULL DEFAULT ''`
- Constraints: `FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT`

### `proveedor_movimientos`
- Origen: `017_integridad_restricciones.sql`
- Columnas (7): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `proveedor_id` (INTEGER) — `NOT NULL`; `fecha` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `referencia_id` (INTEGER); `monto_centavos` (INTEGER) — `NOT NULL`; `nota` (TEXT) — `NOT NULL DEFAULT ''`
- Constraints: `FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE RESTRICT`

### `movimientos_stock`
- Origen: `017_integridad_restricciones.sql`
- Columnas (12): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `producto_id` (INTEGER) — `NOT NULL`; `sku` (TEXT) — `NOT NULL`; `producto_nombre` (TEXT) — `NOT NULL`; `tipo` (TEXT) — `NOT NULL`; `delta_milli` (INTEGER) — `NOT NULL`; `stock_resultante_milli` (INTEGER) — `NOT NULL`; `motivo` (TEXT) — `NOT NULL DEFAULT ''`; `referencia_id` (INTEGER); `usuario_id` (INTEGER); `variante_id` (INTEGER) — `REFERENCES producto_variantes(id) ON DELETE SET NULL` *(agregada en `018_vinculos_items_series.sql`)*
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT`; `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`

### `historial_precios`
- Origen: `017_integridad_restricciones.sql`
- Columnas (12): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `producto_id` (INTEGER) — `NOT NULL`; `sku` (TEXT) — `NOT NULL`; `producto_nombre` (TEXT) — `NOT NULL`; `campo` (TEXT) — `NOT NULL`; `valor_anterior_centavos` (INTEGER) — `NOT NULL CHECK (valor_anterior_centavos >= 0)`; `valor_nuevo_centavos` (INTEGER) — `NOT NULL CHECK (valor_nuevo_centavos >= 0)`; `origen` (TEXT) — `NOT NULL`; `motivo` (TEXT) — `NOT NULL DEFAULT ''`; `usuario_id` (INTEGER); `usuario_nombre` (TEXT) — `NOT NULL DEFAULT 'sistema'`
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT`; `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`

### `producto_series`
- Origen: `017_integridad_restricciones.sql`
- Columnas (9): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `producto_id` (INTEGER) — `NOT NULL`; `variante_id` (INTEGER); `serie` (TEXT) — `NOT NULL UNIQUE COLLATE NOCASE`; `estado` (TEXT) — `NOT NULL DEFAULT 'disponible' CHECK (estado IN ('disponible', 'vendida', 'garantia', 'baja'))`; `venta_id` (INTEGER); `garantia_dias` (INTEGER) — `NOT NULL DEFAULT 180 CHECK (garantia_dias >= 0)`; `nota` (TEXT) — `NOT NULL DEFAULT ''`; `creado_en` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE RESTRICT`; `FOREIGN KEY (variante_id) REFERENCES producto_variantes(id) ON DELETE SET NULL`; `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL`

### `venta_pagos`
- Origen: `017_integridad_restricciones.sql`
- Columnas (6): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `venta_id` (INTEGER) — `NOT NULL`; `medio_pago_codigo` (TEXT) — `NOT NULL`; `monto_centavos` (INTEGER) — `NOT NULL CHECK (monto_centavos >= 0)`; `cuotas` (INTEGER) — `NOT NULL DEFAULT 1 CHECK (cuotas >= 1)`; `referencia` (TEXT) — `NOT NULL DEFAULT ''`
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE`; `FOREIGN KEY (medio_pago_codigo) REFERENCES medios_pago(codigo) ON DELETE RESTRICT`

### `devoluciones`
- Origen: `017_integridad_restricciones.sql`
- Columnas (12): `id` (INTEGER) — `PRIMARY KEY AUTOINCREMENT`; `fecha` (TEXT) — `NOT NULL`; `venta_id` (INTEGER) — `NOT NULL`; `turno_id` (INTEGER); `usuario_id` (INTEGER); `cliente_id` (INTEGER); `medio_pago_codigo` (TEXT) — `NOT NULL`; `reembolso_centavos` (INTEGER) — `NOT NULL CHECK (reembolso_centavos >= 0)`; `costo_centavos` (INTEGER) — `NOT NULL`; `iva_centavos` (INTEGER) — `NOT NULL DEFAULT 0`; `repone_stock` (INTEGER) — `NOT NULL DEFAULT 1 CHECK (repone_stock IN (0, 1))`; `motivo` (TEXT) — `NOT NULL`
- Constraints: `FOREIGN KEY (venta_id) REFERENCES ventas(id)`; `FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL`; `FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL`; `FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL`; `FOREIGN KEY (medio_pago_codigo) REFERENCES medios_pago(codigo) ON DELETE RESTRICT`

## Índices

| Índice | Tipo | Tabla | Columnas | Migración |
| --- | --- | --- | --- | --- |
| `idx_productos_cat` | INDEX | `productos` | `categoria_id` | `001_esquema_inicial.sql` |
| `idx_productos_prov` | INDEX | `productos` | `proveedor_id` | `001_esquema_inicial.sql` |
| `idx_productos_activo` | INDEX | `productos` | `activo, favorito` | `001_esquema_inicial.sql` |
| `idx_codigos_producto` | INDEX | `producto_codigos_barras` | `producto_id` | `001_esquema_inicial.sql` |
| `idx_ventas_fecha` | INDEX | `ventas` | `fecha` | `001_esquema_inicial.sql` |
| `idx_ventas_turno` | INDEX | `ventas` | `turno_id` | `001_esquema_inicial.sql` |
| `idx_ventas_cliente` | INDEX | `ventas` | `cliente_id` | `001_esquema_inicial.sql` |
| `idx_venta_items_venta` | INDEX | `venta_items` | `venta_id` | `001_esquema_inicial.sql` |
| `idx_venta_pagos_venta` | INDEX | `venta_pagos` | `venta_id` | `017_integridad_restricciones.sql` |
| `idx_devoluciones_venta` | INDEX | `devoluciones` | `venta_id` | `017_integridad_restricciones.sql` |
| `idx_devoluciones_turno` | INDEX | `devoluciones` | `turno_id` | `017_integridad_restricciones.sql` |
| `idx_mov_caja_turno` | INDEX | `movimientos_caja` | `turno_id` | `001_esquema_inicial.sql` |
| `idx_mov_stock_producto` | INDEX | `movimientos_stock` | `producto_id, fecha` | `017_integridad_restricciones.sql` |
| `idx_cliente_mov_cliente` | INDEX | `cliente_movimientos` | `cliente_id, fecha` | `016_snapshot_y_fks.sql` |
| `idx_cola_arca_estado` | INDEX | `cola_arca` | `estado` | `001_esquema_inicial.sql` |
| `idx_auditoria_fecha` | INDEX | `auditoria` | `fecha` | `001_esquema_inicial.sql` |
| `idx_sesiones_usuario` | INDEX | `sesiones` | `usuario_id, revocada` | `002_seguridad_y_sesiones.sql` |
| `idx_intentos_login_usuario_fecha` | INDEX | `intentos_login` | `usuario_nombre, fecha` | `002_seguridad_y_sesiones.sql` |
| `idx_auditoria_accion` | INDEX | `auditoria` | `accion, fecha` | `002_seguridad_y_sesiones.sql` |
| `idx_historial_precios_prod` | INDEX | `historial_precios` | `producto_id, fecha` | `017_integridad_restricciones.sql` |
| `idx_historial_precios_fecha` | INDEX | `historial_precios` | `fecha` | `017_integridad_restricciones.sql` |
| `idx_autorizaciones_exp` | INDEX | `autorizaciones_supervisor` | `expira_en, usada` | `006_integridad_y_ley25326.sql` |
| `idx_producto_series_prod` | INDEX | `producto_series` | `producto_id, estado` | `017_integridad_restricciones.sql` |
| `idx_cobros_digitales_estado` | INDEX | `cobros_digitales` | `estado, creado_en` | `008_arca_y_mercadopago_real.sql` |
| `idx_cola_arca_reintento` | INDEX | `cola_arca` | `estado, proximo_reintento_en` | `008_arca_y_mercadopago_real.sql` |
| `idx_conteos_moviles_estado_id` | INDEX | `conteos_moviles` | `estado, id DESC` | `009_escaner_movil.sql` |
| `idx_conteos_moviles_producto_id` | INDEX | `conteos_moviles` | `producto_id` | `009_escaner_movil.sql` |
| `idx_usuarios_rol_id` | INDEX | `usuarios` | `rol_id` | `010_indices_y_integridad.sql` |
| `idx_productos_unidad_id` | INDEX | `productos` | `unidad_id` | `010_indices_y_integridad.sql` |
| `idx_productos_alicuota_iva_id` | INDEX | `productos` | `alicuota_iva_id` | `010_indices_y_integridad.sql` |
| `idx_producto_precios_lista_lista_id` | INDEX | `producto_precios_lista` | `lista_id` | `010_indices_y_integridad.sql` |
| `idx_producto_variantes_producto_id` | INDEX | `producto_variantes` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_producto_lotes_producto_id` | INDEX | `producto_lotes` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_combo_componentes_comp_prod_id` | INDEX | `combo_componentes` | `componente_producto_id` | `010_indices_y_integridad.sql` |
| `idx_clientes_lista_precio_id` | INDEX | `clientes` | `lista_precio_id` | `010_indices_y_integridad.sql` |
| `idx_turnos_caja_caja_id` | INDEX | `turnos_caja` | `caja_id` | `010_indices_y_integridad.sql` |
| `idx_turnos_caja_usuario_id` | INDEX | `turnos_caja` | `usuario_id` | `010_indices_y_integridad.sql` |
| `idx_ventas_usuario_id` | INDEX | `ventas` | `usuario_id` | `010_indices_y_integridad.sql` |
| `idx_ventas_lista_precio_id` | INDEX | `ventas` | `lista_precio_id` | `010_indices_y_integridad.sql` |
| `idx_venta_items_producto_id` | INDEX | `venta_items` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_devoluciones_usuario_id` | INDEX | `devoluciones` | `usuario_id` | `017_integridad_restricciones.sql` |
| `idx_devoluciones_cliente_id` | INDEX | `devoluciones` | `cliente_id` | `017_integridad_restricciones.sql` |
| `idx_devolucion_items_devolucion_id` | INDEX | `devolucion_items` | `devolucion_id` | `010_indices_y_integridad.sql` |
| `idx_devolucion_items_venta_item_id` | INDEX | `devolucion_items` | `venta_item_id` | `010_indices_y_integridad.sql` |
| `idx_devolucion_items_producto_id` | INDEX | `devolucion_items` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_presupuestos_cliente_id` | INDEX | `presupuestos` | `cliente_id` | `010_indices_y_integridad.sql` |
| `idx_presupuestos_venta_id_conv` | INDEX | `presupuestos` | `venta_id_convertida` | `010_indices_y_integridad.sql` |
| `idx_presupuesto_items_presupuesto_id` | INDEX | `presupuesto_items` | `presupuesto_id` | `010_indices_y_integridad.sql` |
| `idx_presupuesto_items_producto_id` | INDEX | `presupuesto_items` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_compras_proveedor_id` | INDEX | `compras` | `proveedor_id` | `010_indices_y_integridad.sql` |
| `idx_compra_items_compra_id` | INDEX | `compra_items` | `compra_id` | `010_indices_y_integridad.sql` |
| `idx_compra_items_producto_id` | INDEX | `compra_items` | `producto_id` | `010_indices_y_integridad.sql` |
| `idx_proveedor_movimientos_prov_id` | INDEX | `proveedor_movimientos` | `proveedor_id` | `017_integridad_restricciones.sql` |
| `idx_movimientos_stock_usuario_id` | INDEX | `movimientos_stock` | `usuario_id` | `017_integridad_restricciones.sql` |
| `idx_cola_arca_venta_id` | INDEX | `cola_arca` | `venta_id` | `010_indices_y_integridad.sql` |
| `idx_cola_arca_devolucion_id` | INDEX | `cola_arca` | `devolucion_id` | `010_indices_y_integridad.sql` |
| `idx_auditoria_usuario_id` | INDEX | `auditoria` | `usuario_id` | `010_indices_y_integridad.sql` |
| `idx_historial_precios_usuario_id` | INDEX | `historial_precios` | `usuario_id` | `017_integridad_restricciones.sql` |
| `idx_autorizaciones_sup_cajero_id` | INDEX | `autorizaciones_supervisor` | `cajero_usuario_id` | `010_indices_y_integridad.sql` |
| `idx_autorizaciones_sup_supervisor_id` | INDEX | `autorizaciones_supervisor` | `supervisor_usuario_id` | `010_indices_y_integridad.sql` |
| `idx_compras_usuario_id` | INDEX | `compras` | `usuario_id` | `010_indices_y_integridad.sql` |
| `idx_venta_items_variante_id` | INDEX | `venta_items` | `variante_id` | `010_indices_y_integridad.sql` |
| `idx_producto_series_variante_id` | INDEX | `producto_series` | `variante_id` | `017_integridad_restricciones.sql` |
| `idx_producto_series_venta_id` | INDEX | `producto_series` | `venta_id` | `017_integridad_restricciones.sql` |
| `idx_cobros_digitales_venta_id` | INDEX | `cobros_digitales` | `venta_id` | `010_indices_y_integridad.sql` |
| `idx_venta_item_lotes_venta_id` | INDEX | `venta_item_lotes` | `venta_id` | `016_snapshot_y_fks.sql` |
| `idx_venta_item_lotes_producto_id` | INDEX | `venta_item_lotes` | `producto_id` | `016_snapshot_y_fks.sql` |
| `idx_venta_item_lotes_lote_id` | INDEX | `venta_item_lotes` | `lote_id` | `016_snapshot_y_fks.sql` |
| `idx_ventas_idempotencia_venta_id` | INDEX | `ventas_idempotencia` | `venta_id` | `011_integridad_idempotencia.sql` |
| `idx_ventas_idempotencia_usuario_id` | INDEX | `ventas_idempotencia` | `usuario_id` | `011_integridad_idempotencia.sql` |
| `idx_cola_arca_lease` | INDEX | `cola_arca` | `estado, lease_expira_en` | `011_integridad_idempotencia.sql` |
| `idx_registro_errores_fecha` | INDEX | `registro_errores` | `creado_en` | `013_integridad_operativa.sql` |
| `uq_turnos_caja_abierto` | UNIQUE | `turnos_caja` | `caja_id` WHERE `abierto = 1` | `013_integridad_operativa.sql` |
| `idx_sesiones_expira` | INDEX | `sesiones` | `expira_en` | `013_integridad_operativa.sql` |
| `idx_intentos_login_fecha` | INDEX | `intentos_login` | `fecha` | `013_integridad_operativa.sql` |
| `idx_alertas_descartadas_vigencia` | INDEX | `alertas_descartadas` | `id, reaparecer_en` | `014_alertas_descartadas.sql` |
| `idx_alertas_descartadas_por` | INDEX | `alertas_descartadas` | `descartada_por` | `014_alertas_descartadas.sql` |
| `idx_usuario_preferencias_usuario_id` | INDEX | `usuario_preferencias` | `usuario_id` | `015_usuario_preferencias.sql` |
| `idx_venta_pagos_medio_pago` | INDEX | `venta_pagos` | `medio_pago_codigo` | `017_integridad_restricciones.sql` |
| `idx_devoluciones_medio_pago` | INDEX | `devoluciones` | `medio_pago_codigo` | `017_integridad_restricciones.sql` |
| `idx_venta_items_serie_id` | INDEX | `venta_items` | `serie_id` | `018_vinculos_items_series.sql` |
| `idx_presupuesto_items_variante_id` | INDEX | `presupuesto_items` | `variante_id` | `018_vinculos_items_series.sql` |
| `idx_presupuesto_items_serie_id` | INDEX | `presupuesto_items` | `serie_id` | `018_vinculos_items_series.sql` |
| `idx_movimientos_stock_variante_id` | INDEX | `movimientos_stock` | `variante_id` | `018_vinculos_items_series.sql` |

## Claves foráneas sin índice líder

Todas las claves foráneas declaradas cuentan con un índice líder (`PRIMARY KEY`, `UNIQUE` o `CREATE INDEX`).

## Duplicaciones de configuración conocidas (estado SSOT)

| Fuente A | Fuente B | Observación |
| --- | --- | --- |
| `perfil_comercio.ancho_ticket` | `impresora_config.ancho_mm` | Ancho de papel térmico duplicado entre perfil comercial y configuración de impresora. |
| `perfil_comercio.abrir_cajon_efectivo` | `impresora_config.abrir_cajon_efectivo` | Pulso de cajón duplicado; fuente operativa debe ser `impresora_config`. |
| `perfil_comercio.copias_ticket` | `impresora_config.copias` | Cantidad de copias térmicas duplicada entre perfil e impresora. |
| `arca_config.condicion_iva` | `arca_config.condicion_iva_emisor` | Condición frente al IVA del emisor duplicada en la misma tabla (`BED-044`). |
| `configuracion (clave='redondeo_pesos')` | `perfil_comercio.redondeo_comercial_centavos` | Revisar sincronización entre tabla clave-valor `configuracion` y `perfil_comercio` (`BED-060`). |
| `configuracion (clave='prefijos_balanza_ean13')` | `balanza_config.prefijo_peso / prefijo_precio` | Revisar unificación de prefijos EAN-13 (`BED-060` / `BED-067`). |

## Triggers

| Trigger | Momento | Evento | Tabla | Migración |
| --- | --- | --- | --- | --- |
| `trg_productos_ai` | AFTER | INSERT | `productos` | `001_esquema_inicial.sql` |
| `trg_productos_ad` | AFTER | DELETE | `productos` | `001_esquema_inicial.sql` |
| `trg_productos_au` | AFTER | UPDATE | `productos` | `001_esquema_inicial.sql` |
