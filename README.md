# Mostrador — ArgenPOS Lite

Sistema de **punto de venta (POS) y gestión comercial local-first** para comercios minoristas de Argentina (kiosco, almacén, fiambrería, indumentaria, ferretería, dietética, farmacia y electrónica).

Reconstruido en **Tauri v2 (Rust) + SQLite WAL + React 19 + TypeScript + Vite**, con aritmética monetaria y fiscal exacta, perfiles multirubro activables dinámicamente, migrador desde el prototipo Blood (`mostrador.json` v1–v7), actualizador automático firmado y documentación/CI/CD automatizados **100% en español**.

## Estado actual: Fases 0–5 completadas (MVP de producción local-first)
- **Fase 0 — Fundación**: Núcleo Rust seguro (`unsafe_code = "forbid"`, sin `unwrap`/`expect` en producción), SQLite **WAL** con **FTS5**, migrador desde `mostrador.json` (v1–v7), actualizador firmado (`tauri-plugin-updater`) y CI/CD completo.
- **Fase 1 — Seguridad y RBAC dinámico**: Argon2id, sesiones CSPRNG revocables, rate-limiting, matriz de 25 permisos granulares, PIN de supervisor y auditoría inmutable.
- **Fase 2 — Core transaccional ACID**: POS con carritos/esperas persistidos, pagos N-mixtos con vuelto exacto, devoluciones parciales prorrateadas (`FIN-01`/`02`/`03`), caja con arqueo por billetes ARS, cuenta corriente bidireccional (`FIN-08`) y presupuestos con vencimiento real (`FIN-09`).
- **Fase 3 — Catálogo dinámico, balanzas y compras**: Categorías, unidades, alícuotas IVA, listas de precios, multi-código/bulto, kardex, aumento masivo con vista previa e historial, parser EAN-13 (`20–29`), lector USB HID en POS, compras multi-ítem y cuenta corriente de proveedores.
- **Fase 4 — UX *Operate*, impresión y reportes P&L**: Responsive + `@media print`, motor ESC/POS PC858 (58mm/80mm, TCP 9100, Windows Spooler, cajón `ESC p`, QR nativo), etiquetas SVG EAN-13/Code 128B, reporte P&L real con ranking ABC y respaldos `.sqlite.gz` con retención.
- **Fase 5 — ARCA/AFIP y cobros digitales**: Certificados X.509 PEM fuera del repo, WSAA/WSFEv1 (A/B/C y NC automáticas en devoluciones), cola outbox offline `cola_arca`, QR oficial ARCA v1, QR interoperable EMVCo (CRC-16/CCITT-FALSE) y configuración Mercado Pago POS.

## Comandos principales
```powershell
pnpm dev              # Servidor de desarrollo Vite
pnpm typecheck        # Verificación estricta de TypeScript
pnpm lint             # ESLint sin warnings
pnpm test             # Pruebas Vitest
pnpm build            # Compilación de producción frontend
pnpm iconos:generar   # Regenera iconos PNG/ICO y favicon
pnpm docs:generar     # Regenera docs/ESQUEMA_BD.md y docs/COMANDOS_IPC.md
pnpm docs:verificar   # Verifica sincronización de docs y versiones (CI)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Documentación
- [PRODUCT.md](PRODUCT.md) — Visión y alcance funcional por fases.
- [DESIGN.md](DESIGN.md) — Sistema de diseño *Operate*, paleta y accesibilidad.
- [ARCHITECTURE.md](ARCHITECTURE.md) — Arquitectura técnica y decisiones de diseño.
- [SECURITY.md](SECURITY.md) — Política de seguridad y manejo de llaves.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Guía de contribución y convenciones en español.
- [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) — Esquema SQLite (generado automáticamente).
- [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md) — Comandos IPC Tauri (generado automáticamente).
- [docs/LANZAMIENTOS.md](docs/LANZAMIENTOS.md) — Publicación de releases firmados y actualizador.
- [CHANGELOG.md](CHANGELOG.md) — Historial de cambios.
