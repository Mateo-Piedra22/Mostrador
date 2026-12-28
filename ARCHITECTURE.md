# Arquitectura Técnica — Mostrador (ArgenPOS Lite Local)

## Capas del Sistema
1. **Shell Nativo (Tauri v2 / Rust)**: Ventana de escritorio liviana, capacidades mínimas en `src-tauri/capabilities/default.json`, cierre limpio garantizando `PRAGMA wal_checkpoint(TRUNCATE)`.
2. **Núcleo de Dominio (`src-tauri/src/core/`)**:
   - `dinero.rs`: `Centavos(i64)`, `Milesimas(i64)`, `PuntosBase(u32)`, aritmética `i128` con redondeo *half-up*.
   - `fecha.rs`: Fechas locales, rangos de reportes y vencimientos sobre timestamps completos.
   - `validacion.rs`: CUIT argentino (Módulo 11 ARCA), EAN-13 (GS1), teléfonos, correos, SKU y PIN.
3. **Persistencia (`src-tauri/src/db/`)**:
   - SQLite WAL (`rusqlite` bundled), `foreign_keys = ON`, `busy_timeout = 5000`.
   - Ubicación por defecto: `%LOCALAPPDATA%\Mostrador\mostrador.db` (fuera de OneDrive).
   - Búsqueda de catálogo acelerada con **FTS5** sincronizado por triggers.
   - Respaldo en caliente con `rusqlite::backup::Backup`.
   - Migrador transaccional desde `mostrador.json` (prototipo Blood v1–v7).
4. **Actualizaciones (`src-tauri/src/actualizador/`)**:
   - `tauri-plugin-updater` consultando `latest.json` firmado en GitHub Releases.
   - Checkpoint WAL previo al reinicio para evitar bloqueos de archivos en Windows.
5. **Frontend (`src/`)**:
   - React 19 + TypeScript estricto + Vite + Vitest.
   - Paridad exacta con Rust en `src/lib/dinero.ts` y `src/lib/validacion.ts`.

## Preparación para ARCA (ex-AFIP)
La tabla `cola_arca`, las alícuotas oficiales en `alicuotas_iva` (incluyendo `10,5% = 1050 bps`) y la validación Módulo 11 de CUIT están presentes desde Fase 0. En Fase 5 se agregará el cliente WSAA/WSFEv1 con outbox offline resiliente.
