# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado automáticamente con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [0.4.0] — 2026-12-27

### 🔒 Seguridad
- **fase-1:** Autenticación local con **Argon2id** (salt CSPRNG), tokens de sesión de 256 bits almacenados solo como SHA-256 y comparación en tiempo constante.
- **fase-1:** Rate-limiting y bloqueo temporal tras intentos fallidos consecutivos, revocación automática de sesiones al cambiar PIN/rol o desactivar usuarios, y protección anti-auto-lockout del último Administrador.
- **fase-1:** Matriz dinámica de 25 permisos granulares por rol (`admin`, `supervisor`, `cajero` y roles personalizados) y autorización puntual por PIN de supervisor sin cerrar sesión.
- **fase-1:** Auditoría inmutable con actor, rol, entidad y detalle en todas las acciones sensibles.

### ✨ Funcionalidades
- **fase-1:** Pantalla de ingreso accesible (`PantallaLogin`), diálogo modal nativo de supervisor (`ModalSupervisor`) y panel de seguridad en 4 pestañas (`PanelSeguridad`).
- **fase-1:** Mejora del generador automático `scripts/generar-docs.mjs` para descubrir dinámicamente todos los módulos de comandos IPC sin `desconocido`.
- **fase-0:** Fundación completa en Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite.
- **fase-0:** Esquema relacional multirubro completo con búsqueda FTS5 y preparación para ARCA/AFIP (`cola_arca`, `alicuotas_iva` incluyendo `10,5%`).
- **fase-0:** Migrador transaccional desde `mostrador.json` (prototipo Blood v1–v7) con verificación de sumas de control y reparación de FKs.
- **fase-0:** Sistema de identidad visual (`assets/logo-mostrador.svg`), temas Papel/Obsidiana WCAG 2.2 y generador automático de iconos PNG/ICO.
- **fase-0:** Banner y comandos del actualizador automático firmado (`tauri-plugin-updater`) con checkpoint WAL previo al reinicio.
- **fase-0:** Automatización de documentación (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`), `cliff.toml` y CI/CD completo en GitHub Actions.
