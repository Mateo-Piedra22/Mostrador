-- Migración 012: SSOT de preferencias de interfaz (P0-E / P1-06 / P1-12).
-- `preferencias_json` fue agregada en 007; `migraciones.rs` la agrega defensivamente
-- si faltase y crea `tema_guardado_en TEXT` antes de ejecutar esta normalización.
-- Se ejecuta de forma idempotente sin modificar la versión de `schema_migrations`.

-- Normaliza nulos o vacíos sin perder ninguna clave existente.
UPDATE perfil_comercio
   SET preferencias_json = COALESCE(NULLIF(TRIM(preferencias_json), ''), '{}')
 WHERE preferencias_json IS NULL OR TRIM(preferencias_json) = '';

-- Descarta JSON heredado que no sea un objeto (no hay claves recuperables).
UPDATE perfil_comercio
   SET preferencias_json = '{}'
 WHERE json_valid(COALESCE(preferencias_json, '{}')) = 0
    OR json_type(COALESCE(preferencias_json, '{}')) != 'object';

-- Asegura un tema válido y completa claves por defecto sin pisar las ya guardadas.
UPDATE perfil_comercio
   SET tema = 'papel'
 WHERE tema IS NULL OR TRIM(tema) = '';

UPDATE perfil_comercio
   SET preferencias_json = json_set(
       COALESCE(preferencias_json, '{}'),
       '$.tema', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.tema'),
           COALESCE(NULLIF(TRIM(tema), ''), 'papel')
       ),
       '$.paleta', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.paleta'),
           'ninguna'
       ),
       '$.sidebar_colapsada', json(CASE
           WHEN json_type(COALESCE(preferencias_json, '{}'), '$.sidebar_colapsada') = 'true' THEN 'true'
           ELSE 'false'
       END),
       '$.densidad', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.densidad'),
           'comoda'
       ),
       '$.toast_posicion', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.toast_posicion'),
           'top-right'
       ),
       '$.tabs', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.tabs'),
           json('{}')
       ),
       '$.filtros', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.filtros'),
           json('{}')
       ),
       '$.pos', COALESCE(
           json_extract(COALESCE(preferencias_json, '{}'), '$.pos'),
           json('{}')
       )
   )
 WHERE json_valid(COALESCE(preferencias_json, '{}')) = 1
   AND json_type(COALESCE(preferencias_json, '{}')) = 'object'
   AND (
       json_type(COALESCE(preferencias_json, '{}'), '$.tema') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.paleta') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.sidebar_colapsada') NOT IN ('true', 'false')
       OR json_type(COALESCE(preferencias_json, '{}'), '$.densidad') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.toast_posicion') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.tabs') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.filtros') IS NULL
       OR json_type(COALESCE(preferencias_json, '{}'), '$.pos') IS NULL
   );

-- Marca el origen del tema guardado para contrastar con la caché anti-FOUC del cliente.
UPDATE perfil_comercio
   SET tema_guardado_en = actualizado_en
 WHERE tema_guardado_en IS NULL;
