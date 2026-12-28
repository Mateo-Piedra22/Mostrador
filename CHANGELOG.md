# Historial de Cambios — Mostrador (ArgenPOS Lite)

Todas las modificaciones notables de este proyecto se documentan en este archivo (generado automáticamente con `git-cliff` en cada release).
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [0.4.0] — 2026-12-27

### ✨ Funcionalidades
- **fase-0:** Fundación completa en Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite.
- **fase-0:** Esquema relacional multirubro completo con búsqueda FTS5 y preparación para ARCA/AFIP (`cola_arca`, `alicuotas_iva` incluyendo `10,5%`).
- **fase-0:** Migrador transaccional desde `mostrador.json` (prototipo Blood v1–v7) con verificación de sumas de control y reparación de FKs.
- **fase-0:** Sistema de identidad visual (`assets/logo-mostrador.svg`), temas Papel/Obsidiana WCAG 2.2 y generador automático de iconos PNG/ICO.
- **fase-0:** Banner y comandos del actualizador automático firmado (`tauri-plugin-updater`) con checkpoint WAL previo al reinicio.
- **fase-0:** Automatización de documentación (`docs/ESQUEMA_BD.md`, `docs/COMANDOS_IPC.md`), `cliff.toml` y CI/CD completo en GitHub Actions.
