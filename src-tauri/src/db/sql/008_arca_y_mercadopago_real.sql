-- Migración 8: ARCA real (WSAA/WSFEv1 RG 5616/5614), alertas X.509, cobros digitales Transferencias 3.0 y Mercado Pago Orders/Point (Fase 10).
-- Nunca almacena claves privadas ni Access Tokens de Mercado Pago en texto plano.

ALTER TABLE arca_config ADD COLUMN emision_automatica INTEGER NOT NULL DEFAULT 0;
ALTER TABLE arca_config ADD COLUMN condicion_iva_emisor TEXT NOT NULL DEFAULT 'monotributo';
ALTER TABLE arca_config ADD COLUMN condicion_iva_cache_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE arca_config ADD COLUMN cert_vencimiento TEXT NOT NULL DEFAULT '';
ALTER TABLE arca_config ADD COLUMN cert_subject TEXT NOT NULL DEFAULT '';

ALTER TABLE cola_arca ADD COLUMN proximo_reintento_en TEXT;
ALTER TABLE cola_arca ADD COLUMN condicion_iva_receptor_id INTEGER NOT NULL DEFAULT 5;
ALTER TABLE cola_arca ADD COLUMN doc_tipo INTEGER NOT NULL DEFAULT 99;
ALTER TABLE cola_arca ADD COLUMN doc_nro TEXT NOT NULL DEFAULT '0';
ALTER TABLE cola_arca ADD COLUMN cbte_asoc_tipo INTEGER;
ALTER TABLE cola_arca ADD COLUMN cbte_asoc_pto_vta INTEGER;
ALTER TABLE cola_arca ADD COLUMN cbte_asoc_nro INTEGER;
ALTER TABLE cola_arca ADD COLUMN observaciones_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE cobro_digital_config ADD COLUMN cuit_comercio TEXT NOT NULL DEFAULT '';
ALTER TABLE cobro_digital_config ADD COLUMN cbu_cvu TEXT NOT NULL DEFAULT '';
ALTER TABLE cobro_digital_config ADD COLUMN mcc TEXT NOT NULL DEFAULT '5411';
ALTER TABLE cobro_digital_config ADD COLUMN mp_point_device_id TEXT NOT NULL DEFAULT '';
ALTER TABLE cobro_digital_config ADD COLUMN mp_sandbox INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cobro_digital_config ADD COLUMN mp_token_configurado INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS cobros_digitales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor TEXT NOT NULL,
    external_reference TEXT NOT NULL UNIQUE,
    order_id TEXT,
    venta_id INTEGER,
    monto_centavos INTEGER NOT NULL CHECK (monto_centavos >= 0),
    estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado', 'vencido', 'cancelado')),
    qr_payload TEXT NOT NULL DEFAULT '',
    raw_estado_json TEXT NOT NULL DEFAULT '{}',
    intentos INTEGER NOT NULL DEFAULT 0,
    ultimo_error TEXT NOT NULL DEFAULT '',
    expira_en TEXT,
    creado_en TEXT NOT NULL,
    actualizado_en TEXT NOT NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_cobros_digitales_estado ON cobros_digitales(estado, creado_en);
CREATE INDEX IF NOT EXISTS idx_cola_arca_reintento ON cola_arca(estado, proximo_reintento_en);
