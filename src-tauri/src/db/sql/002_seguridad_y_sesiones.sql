-- Migración 2: Endurecimiento de sesiones, revocación y auditoría detallada con entidad.

ALTER TABLE sesiones ADD COLUMN revocada INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sesiones ADD COLUMN ultimo_uso_en TEXT NOT NULL DEFAULT '';

ALTER TABLE auditoria ADD COLUMN entidad TEXT NOT NULL DEFAULT '';
ALTER TABLE auditoria ADD COLUMN entidad_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_sesiones_usuario ON sesiones(usuario_id, revocada);
CREATE INDEX IF NOT EXISTS idx_intentos_login_usuario_fecha ON intentos_login(usuario_nombre, fecha);
CREATE INDEX IF NOT EXISTS idx_auditoria_accion ON auditoria(accion, fecha);
