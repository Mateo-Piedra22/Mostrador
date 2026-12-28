-- Migración 7: Perfil completo del comercio, imágenes WebP, generador SKU, lotes en compras, series/garantía y respaldos avanzados (Fase 8).

ALTER TABLE perfil_comercio ADD COLUMN razon_social TEXT NOT NULL DEFAULT '';
ALTER TABLE perfil_comercio ADD COLUMN ingresos_brutos TEXT NOT NULL DEFAULT '';
ALTER TABLE perfil_comercio ADD COLUMN inicio_actividades TEXT NOT NULL DEFAULT '';
ALTER TABLE perfil_comercio ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE perfil_comercio ADD COLUMN politica_cambio TEXT NOT NULL DEFAULT 'Cambios dentro de los 30 días presentando este comprobante.';
ALTER TABLE perfil_comercio ADD COLUMN formato_sku_modo TEXT NOT NULL DEFAULT 'secuencial';
ALTER TABLE perfil_comercio ADD COLUMN formato_sku_prefijo TEXT NOT NULL DEFAULT 'PROD';
ALTER TABLE perfil_comercio ADD COLUMN formato_sku_separador TEXT NOT NULL DEFAULT '-';
ALTER TABLE perfil_comercio ADD COLUMN formato_sku_ancho INTEGER NOT NULL DEFAULT 4;
ALTER TABLE perfil_comercio ADD COLUMN formato_sku_plantilla TEXT NOT NULL DEFAULT '{CAT:3}-{NOM:3}-{NUM}';
ALTER TABLE perfil_comercio ADD COLUMN sku_inmutable_impreso INTEGER NOT NULL DEFAULT 1;
ALTER TABLE perfil_comercio ADD COLUMN sku_secuencia INTEGER NOT NULL DEFAULT 1;
ALTER TABLE perfil_comercio ADD COLUMN redondeo_comercial_centavos INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE perfil_comercio ADD COLUMN impresion_automatica INTEGER NOT NULL DEFAULT 0;
ALTER TABLE perfil_comercio ADD COLUMN abrir_cajon_efectivo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE perfil_comercio ADD COLUMN copias_ticket INTEGER NOT NULL DEFAULT 1;
ALTER TABLE perfil_comercio ADD COLUMN copias_a4 INTEGER NOT NULL DEFAULT 1;
ALTER TABLE perfil_comercio ADD COLUMN alerta_suba_costo_bps INTEGER NOT NULL DEFAULT 1500;
ALTER TABLE perfil_comercio ADD COLUMN codepage_escpos INTEGER NOT NULL DEFAULT 19;
ALTER TABLE perfil_comercio ADD COLUMN preferencias_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE perfil_comercio ADD COLUMN onboarding_completado INTEGER NOT NULL DEFAULT 0;

ALTER TABLE productos ADD COLUMN imagen_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE productos ADD COLUMN imagen_alt TEXT NOT NULL DEFAULT '';
ALTER TABLE producto_variantes ADD COLUMN imagen_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE producto_variantes ADD COLUMN imagen_alt TEXT NOT NULL DEFAULT '';

ALTER TABLE compra_items ADD COLUMN lote TEXT NOT NULL DEFAULT '';
ALTER TABLE compra_items ADD COLUMN vence_el TEXT NOT NULL DEFAULT '';

ALTER TABLE respaldo_config ADD COLUMN incluir_imagenes INTEGER NOT NULL DEFAULT 1;
ALTER TABLE respaldo_config ADD COLUMN respaldar_al_cerrar_turno INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS producto_series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL,
    variante_id INTEGER,
    serie TEXT NOT NULL UNIQUE COLLATE NOCASE,
    estado TEXT NOT NULL DEFAULT 'disponible',
    venta_id INTEGER,
    garantia_dias INTEGER NOT NULL DEFAULT 180 CHECK (garantia_dias >= 0),
    nota TEXT NOT NULL DEFAULT '',
    creado_en TEXT NOT NULL,
    FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
    FOREIGN KEY (variante_id) REFERENCES producto_variantes(id) ON DELETE SET NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_producto_series_prod ON producto_series(producto_id, estado);
