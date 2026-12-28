-- Migración 5: Configuración ARCA/AFIP (ex-AFIP), cache de tokens WSAA y cobros digitales QR/MP (Fase 5)

CREATE TABLE IF NOT EXISTS arca_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    habilitado INTEGER NOT NULL DEFAULT 0,
    ambiente TEXT NOT NULL DEFAULT 'homologacion' CHECK (ambiente IN ('homologacion', 'produccion')),
    cuit_emisor TEXT NOT NULL DEFAULT '',
    razon_social TEXT NOT NULL DEFAULT '',
    punto_venta INTEGER NOT NULL DEFAULT 1 CHECK (punto_venta BETWEEN 1 AND 99999),
    condicion_iva TEXT NOT NULL DEFAULT 'monotributo',
    inicio_actividades TEXT NOT NULL DEFAULT '',
    ruta_certificado_pem TEXT NOT NULL DEFAULT '',
    ruta_clave_privada_pem TEXT NOT NULL DEFAULT '',
    emitir_nc_automatica INTEGER NOT NULL DEFAULT 1,
    actualizado_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arca_tokens_ta (
    ambiente TEXT PRIMARY KEY,
    token TEXT NOT NULL,
    sign TEXT NOT NULL,
    generado_en TEXT NOT NULL,
    expira_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cobro_digital_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    qr_habilitado INTEGER NOT NULL DEFAULT 0,
    proveedor TEXT NOT NULL DEFAULT 'transferencia_3_0',
    alias_cbu TEXT NOT NULL DEFAULT '',
    nombre_comercio_qr TEXT NOT NULL DEFAULT '',
    ciudad_qr TEXT NOT NULL DEFAULT 'Buenos Aires',
    mp_habilitado INTEGER NOT NULL DEFAULT 0,
    mp_pos_external_id TEXT NOT NULL DEFAULT '',
    mp_user_id TEXT NOT NULL DEFAULT '',
    actualizado_en TEXT NOT NULL
);
