-- Migración 014: descartes de alertas operativas (P1-04 / P1-05).
--
-- Permite ignorar o aplazar alertas del panel operativo sin perder el dato real.
-- Un descarte con `reaparecer_en` NULL es indefinido; si tiene fecha, la alerta
-- vuelve a mostrarse cuando esa fecha ya pasó.
--
-- Se aplica de forma idempotente en cada apertura (igual que 012 y 013) sin
-- alterar la versión registrada en `schema_migrations`.

CREATE TABLE IF NOT EXISTS alertas_descartadas (
  id TEXT NOT NULL,
  clave_entidad TEXT NOT NULL DEFAULT '',
  descartada_en TEXT NOT NULL,
  descartada_por INTEGER,
  reaparecer_en TEXT,
  motivo TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (id, clave_entidad),
  FOREIGN KEY (descartada_por) REFERENCES usuarios(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_alertas_descartadas_vigencia ON alertas_descartadas(id, reaparecer_en);
CREATE INDEX IF NOT EXISTS idx_alertas_descartadas_por ON alertas_descartadas(descartada_por);
