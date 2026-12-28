-- Migración 4: Configuración de impresión térmica ESC/POS y respaldos comprimidos (Fase 4)

CREATE TABLE IF NOT EXISTS impresora_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    tipo_conexion TEXT NOT NULL DEFAULT 'navegador',
    ancho_mm INTEGER NOT NULL DEFAULT 80 CHECK (ancho_mm IN (58, 80)),
    host_tcp TEXT NOT NULL DEFAULT '',
    puerto_tcp INTEGER NOT NULL DEFAULT 9100 CHECK (puerto_tcp BETWEEN 1 AND 65535),
    nombre_spooler TEXT NOT NULL DEFAULT '',
    abrir_cajon_efectivo INTEGER NOT NULL DEFAULT 0,
    cortar_papel INTEGER NOT NULL DEFAULT 1,
    copias INTEGER NOT NULL DEFAULT 1 CHECK (copias BETWEEN 1 AND 5),
    actualizado_en TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS respaldo_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    automatico_habilitado INTEGER NOT NULL DEFAULT 1,
    frecuencia_horas INTEGER NOT NULL DEFAULT 24 CHECK (frecuencia_horas BETWEEN 1 AND 720),
    retencion_maxima INTEGER NOT NULL DEFAULT 15 CHECK (retencion_maxima BETWEEN 1 AND 200),
    comprimir_gzip INTEGER NOT NULL DEFAULT 1,
    ultimo_respaldo_en TEXT NOT NULL DEFAULT '',
    actualizado_en TEXT NOT NULL
);
