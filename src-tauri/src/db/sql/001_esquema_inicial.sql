-- Esquema inicial de Mostrador (ArgenPOS Lite Local) — Versión 1
-- Todas las cifras monetarias se almacenan en centavos enteros (INTEGER).
-- Todas las cantidades se almacenan en milésimas enteras (INTEGER: 1000 = 1 u. / 1 kg).
-- Todos los porcentajes y alícuotas se almacenan en basis points (10000 = 100%, 1050 = 10,5%).

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL,
    aplicada_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS perfil_comercio (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    nombre_comercio TEXT NOT NULL DEFAULT 'Mostrador',
    subtitulo TEXT NOT NULL DEFAULT 'ArgenPOS Lite',
    rubro_activo TEXT NOT NULL DEFAULT 'general',
    cuit TEXT NOT NULL DEFAULT '',
    condicion_iva TEXT NOT NULL DEFAULT 'monotributo',
    direccion TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '',
    contacto TEXT NOT NULL DEFAULT '',
    encabezado_ticket TEXT NOT NULL DEFAULT 'Comprobante interno no fiscal',
    pie_ticket TEXT NOT NULL DEFAULT 'Gracias por su compra',
    ancho_ticket TEXT NOT NULL DEFAULT '80mm',
    moneda_simbolo TEXT NOT NULL DEFAULT '$',
    tema TEXT NOT NULL DEFAULT 'papel',
    -- Módulos multirubro activables dinámicamente
    mod_variantes INTEGER NOT NULL DEFAULT 0,
    mod_balanzas_ean13 INTEGER NOT NULL DEFAULT 0,
    mod_lotes_vencimientos INTEGER NOT NULL DEFAULT 0,
    mod_series_garantia INTEGER NOT NULL DEFAULT 0,
    mod_listas_precios INTEGER NOT NULL DEFAULT 0,
    mod_combos_promos INTEGER NOT NULL DEFAULT 0,
    mod_cuentas_corrientes INTEGER NOT NULL DEFAULT 1,
    mod_arca_fiscal INTEGER NOT NULL DEFAULT 0,
    actualizado_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS configuracion (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL,
    descripcion TEXT NOT NULL DEFAULT '',
    actualizado_en TEXT NOT NULL
);

-- Alícuotas de IVA oficiales en Argentina (basis points: 1050 = 10,5%)
CREATE TABLE IF NOT EXISTS alicuotas_iva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo_arca INTEGER NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    tasa_bps INTEGER NOT NULL CHECK (tasa_bps >= 0 AND tasa_bps <= 10000),
    predeterminada INTEGER NOT NULL DEFAULT 0,
    activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS unidades_medida (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    permite_decimales INTEGER NOT NULL DEFAULT 0,
    paso_milli INTEGER NOT NULL DEFAULT 1000 CHECK (paso_milli > 0),
    accesos_rapidos_json TEXT NOT NULL DEFAULT '[]',
    activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS medios_pago (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    tipo TEXT NOT NULL,
    ajuste_bps INTEGER NOT NULL DEFAULT 0,
    impacta_caja_fisica INTEGER NOT NULL DEFAULT 0,
    requiere_cliente INTEGER NOT NULL DEFAULT 0,
    permite_cuotas INTEGER NOT NULL DEFAULT 0,
    cuotas_csv TEXT NOT NULL DEFAULT '1',
    orden INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS denominaciones_efectivo (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    valor_centavos INTEGER NOT NULL UNIQUE CHECK (valor_centavos > 0),
    etiqueta TEXT NOT NULL,
    orden INTEGER NOT NULL DEFAULT 0,
    activa INTEGER NOT NULL DEFAULT 1
);

-- Seguridad, usuarios y matriz granular de permisos
CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    descripcion TEXT NOT NULL DEFAULT '',
    sistema INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rol_permisos (
    rol_id INTEGER NOT NULL,
    permiso TEXT NOT NULL,
    PRIMARY KEY (rol_id, permiso),
    FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
    rol_id INTEGER NOT NULL,
    pin_hash TEXT NOT NULL DEFAULT '',
    activo INTEGER NOT NULL DEFAULT 1,
    creado_en TEXT NOT NULL,
    FOREIGN KEY (rol_id) REFERENCES roles(id)
);

CREATE TABLE IF NOT EXISTS sesiones (
    token_hash TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL,
    creada_en TEXT NOT NULL,
    expira_en TEXT NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS intentos_login (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_nombre TEXT NOT NULL,
    exitoso INTEGER NOT NULL,
    fecha TEXT NOT NULL
);

-- Catálogo multirubro
CREATE TABLE IF NOT EXISTS categorias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL DEFAULT '',
    orden INTEGER NOT NULL DEFAULT 0,
    activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS listas_precios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    ajuste_bps INTEGER NOT NULL DEFAULT 0,
    predeterminada INTEGER NOT NULL DEFAULT 0,
    activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS proveedores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
    cuit TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    saldo_centavos INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nombre TEXT NOT NULL,
    variante TEXT NOT NULL DEFAULT '',
    marca TEXT NOT NULL DEFAULT '',
    ubicacion TEXT NOT NULL DEFAULT '',
    categoria_id INTEGER,
    proveedor_id INTEGER,
    unidad_id INTEGER,
    alicuota_iva_id INTEGER,
    costo_centavos INTEGER NOT NULL DEFAULT 0,
    precio_centavos INTEGER NOT NULL DEFAULT 0,
    stock_milli INTEGER NOT NULL DEFAULT 0,
    stock_min_milli INTEGER NOT NULL DEFAULT 0,
    stock_obj_milli INTEGER NOT NULL DEFAULT 0,
    controla_stock INTEGER NOT NULL DEFAULT 1,
    es_pesable INTEGER NOT NULL DEFAULT 0,
    es_combo INTEGER NOT NULL DEFAULT 0,
    favorito INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1,
    actualizado_en TEXT NOT NULL,
    FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
    FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE SET NULL,
    FOREIGN KEY (unidad_id) REFERENCES unidades_medida(id) ON DELETE SET NULL,
    FOREIGN KEY (alicuota_iva_id) REFERENCES alicuotas_iva(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS producto_codigos_barras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    codigo TEXT NOT NULL UNIQUE COLLATE NOCASE,
    es_principal INTEGER NOT NULL DEFAULT 0,
    cantidad_bulto_milli INTEGER NOT NULL DEFAULT 1000,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS producto_precios_lista (
    producto_id INTEGER NOT NULL,
    lista_id INTEGER NOT NULL,
    precio_centavos INTEGER NOT NULL,
    PRIMARY KEY (producto_id, lista_id),
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (lista_id) REFERENCES listas_precios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS producto_variantes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    atributos_json TEXT NOT NULL,
    sku_variante TEXT NOT NULL UNIQUE COLLATE NOCASE,
    stock_milli INTEGER NOT NULL DEFAULT 0,
    precio_extra_centavos INTEGER NOT NULL DEFAULT 0,
    activa INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS producto_lotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    lote TEXT NOT NULL,
    vence_el TEXT NOT NULL,
    cantidad_milli INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS combo_componentes (
    combo_producto_id INTEGER NOT NULL,
    componente_producto_id INTEGER NOT NULL,
    cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
    PRIMARY KEY (combo_producto_id, componente_producto_id),
    FOREIGN KEY (combo_producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (componente_producto_id) REFERENCES productos(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS promociones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    tipo TEXT NOT NULL,
    reglas_json TEXT NOT NULL,
    desde TEXT NOT NULL DEFAULT '',
    hasta TEXT NOT NULL DEFAULT '',
    activa INTEGER NOT NULL DEFAULT 1
);

-- Búsqueda instantánea FTS5 sincronizada por triggers
CREATE VIRTUAL TABLE IF NOT EXISTS productos_fts USING fts5(
    sku,
    nombre,
    variante,
    marca,
    content='productos',
    content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS trg_productos_ai AFTER INSERT ON productos BEGIN
    INSERT INTO productos_fts(rowid, sku, nombre, variante, marca)
    VALUES (new.id, new.sku, new.nombre, new.variante, new.marca);
END;

CREATE TRIGGER IF NOT EXISTS trg_productos_ad AFTER DELETE ON productos BEGIN
    INSERT INTO productos_fts(productos_fts, rowid, sku, nombre, variante, marca)
    VALUES ('delete', old.id, old.sku, old.nombre, old.variante, old.marca);
END;

CREATE TRIGGER IF NOT EXISTS trg_productos_au AFTER UPDATE ON productos BEGIN
    INSERT INTO productos_fts(productos_fts, rowid, sku, nombre, variante, marca)
    VALUES ('delete', old.id, old.sku, old.nombre, old.variante, old.marca);
    INSERT INTO productos_fts(rowid, sku, nombre, variante, marca)
    VALUES (new.id, new.sku, new.nombre, new.variante, new.marca);
END;

-- Clientes y cuenta corriente bidireccional (negativo = a favor / seña, positivo = deuda)
CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    documento TEXT NOT NULL DEFAULT '',
    condicion_iva TEXT NOT NULL DEFAULT 'consumidor_final',
    telefono TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    lista_precio_id INTEGER,
    descuento_bps INTEGER NOT NULL DEFAULT 0,
    saldo_centavos INTEGER NOT NULL DEFAULT 0,
    limite_centavos INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (lista_precio_id) REFERENCES listas_precios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS cliente_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL,
    referencia_id INTEGER,
    monto_centavos INTEGER NOT NULL,
    medio_pago_codigo TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE
);

-- Cajas, turnos y arqueos
CREATE TABLE IF NOT EXISTS cajas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE,
    punto_venta_arca INTEGER NOT NULL DEFAULT 1,
    activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS turnos_caja (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    caja_id INTEGER NOT NULL,
    usuario_id INTEGER,
    abierto_en TEXT NOT NULL,
    cerrado_en TEXT,
    fondo_inicial_centavos INTEGER NOT NULL DEFAULT 0,
    esperado_centavos INTEGER NOT NULL DEFAULT 0,
    contado_centavos INTEGER NOT NULL DEFAULT 0,
    diferencia_centavos INTEGER NOT NULL DEFAULT 0,
    arqueo_denominaciones_json TEXT NOT NULL DEFAULT '{}',
    snapshot_json TEXT,
    nota_apertura TEXT NOT NULL DEFAULT '',
    nota_cierre TEXT NOT NULL DEFAULT '',
    abierto INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (caja_id) REFERENCES cajas(id),
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS movimientos_caja (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    turno_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL,
    concepto TEXT NOT NULL,
    monto_centavos INTEGER NOT NULL,
    referencia_tipo TEXT NOT NULL DEFAULT '',
    referencia_id INTEGER,
    anulado INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (turno_id) REFERENCES turnos_caja(id)
);

-- Ventas, ítems, pagos N-mixtos y devoluciones
CREATE TABLE IF NOT EXISTS ventas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    turno_id INTEGER,
    usuario_id INTEGER,
    vendedor_nombre TEXT NOT NULL DEFAULT 'Mostrador',
    cliente_id INTEGER,
    cliente_nombre TEXT NOT NULL DEFAULT 'Consumidor final',
    lista_precio_id INTEGER,
    subtotal_centavos INTEGER NOT NULL,
    descuento_bps INTEGER NOT NULL DEFAULT 0,
    descuento_centavos INTEGER NOT NULL DEFAULT 0,
    ajuste_pago_etiqueta TEXT NOT NULL DEFAULT '',
    ajuste_pago_centavos INTEGER NOT NULL DEFAULT 0,
    redondeo_centavos INTEGER NOT NULL DEFAULT 0,
    iva_centavos INTEGER NOT NULL DEFAULT 0,
    total_centavos INTEGER NOT NULL,
    costo_total_centavos INTEGER NOT NULL,
    abonado_centavos INTEGER NOT NULL DEFAULT 0,
    vuelto_centavos INTEGER NOT NULL DEFAULT 0,
    nota TEXT NOT NULL DEFAULT '',
    anulada INTEGER NOT NULL DEFAULT 0,
    anulada_en TEXT,
    FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL,
    FOREIGN KEY (lista_precio_id) REFERENCES listas_precios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS venta_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    producto_id INTEGER,
    sku TEXT NOT NULL,
    nombre TEXT NOT NULL,
    variante TEXT NOT NULL DEFAULT '',
    unidad TEXT NOT NULL DEFAULT 'u.',
    cantidad_milli INTEGER NOT NULL,
    precio_unit_centavos INTEGER NOT NULL,
    costo_unit_centavos INTEGER NOT NULL,
    alicuota_iva_bps INTEGER NOT NULL DEFAULT 2100,
    total_linea_centavos INTEGER NOT NULL,
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS venta_pagos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    medio_pago_codigo TEXT NOT NULL,
    monto_centavos INTEGER NOT NULL,
    cuotas INTEGER NOT NULL DEFAULT 1,
    referencia TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS devoluciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    venta_id INTEGER NOT NULL,
    turno_id INTEGER,
    usuario_id INTEGER,
    cliente_id INTEGER,
    medio_pago_codigo TEXT NOT NULL,
    reembolso_centavos INTEGER NOT NULL,
    costo_centavos INTEGER NOT NULL,
    iva_centavos INTEGER NOT NULL DEFAULT 0,
    repone_stock INTEGER NOT NULL DEFAULT 1,
    motivo TEXT NOT NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id),
    FOREIGN KEY (turno_id) REFERENCES turnos_caja(id) ON DELETE SET NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS devolucion_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    devolucion_id INTEGER NOT NULL,
    venta_item_id INTEGER,
    producto_id INTEGER,
    sku TEXT NOT NULL,
    nombre TEXT NOT NULL,
    cantidad_milli INTEGER NOT NULL,
    monto_centavos INTEGER NOT NULL,
    costo_centavos INTEGER NOT NULL,
    FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON DELETE CASCADE,
    FOREIGN KEY (venta_item_id) REFERENCES venta_items(id) ON DELETE SET NULL,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
);

-- Presupuestos / cotizaciones
CREATE TABLE IF NOT EXISTS presupuestos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    valido_dias INTEGER NOT NULL DEFAULT 7,
    vendedor_nombre TEXT NOT NULL DEFAULT 'Mostrador',
    cliente_id INTEGER,
    cliente_nombre TEXT NOT NULL DEFAULT 'Consumidor final',
    subtotal_centavos INTEGER NOT NULL,
    descuento_bps INTEGER NOT NULL DEFAULT 0,
    descuento_centavos INTEGER NOT NULL DEFAULT 0,
    total_centavos INTEGER NOT NULL,
    estado TEXT NOT NULL DEFAULT 'abierto',
    venta_id_convertida INTEGER,
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE SET NULL,
    FOREIGN KEY (venta_id_convertida) REFERENCES ventas(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS presupuesto_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    presupuesto_id INTEGER NOT NULL,
    producto_id INTEGER,
    sku TEXT NOT NULL,
    nombre TEXT NOT NULL,
    variante TEXT NOT NULL DEFAULT '',
    unidad TEXT NOT NULL DEFAULT 'u.',
    cantidad_milli INTEGER NOT NULL,
    precio_unit_centavos INTEGER NOT NULL,
    costo_unit_centavos INTEGER NOT NULL,
    total_linea_centavos INTEGER NOT NULL,
    FOREIGN KEY (presupuesto_id) REFERENCES presupuestos(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
);

-- Compras multi-ítem y cuenta corriente de proveedores
CREATE TABLE IF NOT EXISTS compras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    proveedor_id INTEGER,
    proveedor_nombre TEXT NOT NULL DEFAULT '',
    nro_comprobante TEXT NOT NULL DEFAULT '',
    total_centavos INTEGER NOT NULL,
    pagado_de_caja INTEGER NOT NULL DEFAULT 0,
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS compra_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compra_id INTEGER NOT NULL,
    producto_id INTEGER,
    sku TEXT NOT NULL,
    nombre TEXT NOT NULL,
    cantidad_milli INTEGER NOT NULL,
    costo_unit_centavos INTEGER NOT NULL,
    total_centavos INTEGER NOT NULL,
    FOREIGN KEY (compra_id) REFERENCES compras(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS proveedor_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor_id INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL,
    referencia_id INTEGER,
    monto_centavos INTEGER NOT NULL,
    nota TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE CASCADE
);

-- Kardex completo (sin truncamiento)
CREATE TABLE IF NOT EXISTS movimientos_stock (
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
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- Carritos activos y tickets en espera persistidos en disco
CREATE TABLE IF NOT EXISTS carritos_activos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clave_sesion TEXT NOT NULL,
    etiqueta TEXT NOT NULL DEFAULT '',
    estado_json TEXT NOT NULL,
    es_espera INTEGER NOT NULL DEFAULT 0,
    actualizado_en TEXT NOT NULL
);

-- Cola offline de facturación electrónica ARCA (ex-AFIP) — Fase 5
CREATE TABLE IF NOT EXISTS cola_arca (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER,
    devolucion_id INTEGER,
    tipo_comprobante INTEGER NOT NULL,
    punto_venta INTEGER NOT NULL,
    numero_comprobante INTEGER,
    estado TEXT NOT NULL DEFAULT 'pendiente',
    cae TEXT NOT NULL DEFAULT '',
    cae_vencimiento TEXT NOT NULL DEFAULT '',
    qr_payload TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL,
    error_ultimo TEXT NOT NULL DEFAULT '',
    intentos INTEGER NOT NULL DEFAULT 0,
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL,
    FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON DELETE SET NULL
);

-- Auditoría inmutable con actor y rol
CREATE TABLE IF NOT EXISTS auditoria (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    usuario_id INTEGER,
    usuario_nombre TEXT NOT NULL DEFAULT 'sistema',
    rol_codigo TEXT NOT NULL DEFAULT 'sistema',
    accion TEXT NOT NULL,
    detalle TEXT NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- Índices para consultas rápidas a escala (50.000+ ventas / 10.000+ productos)
CREATE INDEX IF NOT EXISTS idx_productos_cat ON productos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_productos_prov ON productos(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_productos_activo ON productos(activo, favorito);
CREATE INDEX IF NOT EXISTS idx_codigos_producto ON producto_codigos_barras(producto_id);
CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha);
CREATE INDEX IF NOT EXISTS idx_ventas_turno ON ventas(turno_id);
CREATE INDEX IF NOT EXISTS idx_ventas_cliente ON ventas(cliente_id);
CREATE INDEX IF NOT EXISTS idx_venta_items_venta ON venta_items(venta_id);
CREATE INDEX IF NOT EXISTS idx_venta_pagos_venta ON venta_pagos(venta_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_venta ON devoluciones(venta_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_turno ON devoluciones(turno_id);
CREATE INDEX IF NOT EXISTS idx_mov_caja_turno ON movimientos_caja(turno_id);
CREATE INDEX IF NOT EXISTS idx_mov_stock_producto ON movimientos_stock(producto_id, fecha);
CREATE INDEX IF NOT EXISTS idx_cliente_mov_cliente ON cliente_movimientos(cliente_id, fecha);
CREATE INDEX IF NOT EXISTS idx_cola_arca_estado ON cola_arca(estado);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(fecha);
