-- Migración 015: preferencias de interfaz aisladas por usuario (N-P1-13).
--
-- Separa preferencias personales (tema, paleta, densidad, sidebar, posición de
-- toasts, tabs, filtros, estado POS) de `perfil_comercio.preferencias_json`,
-- impidiendo que un cajero sobrescriba la configuración global de otros usuarios.

CREATE TABLE IF NOT EXISTS usuario_preferencias (
    usuario_id INTEGER PRIMARY KEY,
    preferencias_json TEXT NOT NULL DEFAULT '{}',
    actualizado_en TEXT NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- Índice explícito para compatibilidad con PRAGMA index_list (INTEGER PRIMARY KEY no figura allí).
CREATE INDEX IF NOT EXISTS idx_usuario_preferencias_usuario_id ON usuario_preferencias(usuario_id);
