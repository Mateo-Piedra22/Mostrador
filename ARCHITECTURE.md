# Arquitectura Técnica — Mostrador (ArgenPOS Lite Local)

## Estructura del repositorio

```text
Mostrador/
├── assets/                   # Isotipo SVG maestro (logo-mostrador.svg)
├── docs/                     # Guía de usuario, matriz de normas, lanzamientos y docs generados
├── fixtures/                 # Fixture anonimizado del prototipo Blood (v7, usado en tests)
├── scripts/                  # Generador de iconos PNG/ICO y docs/COMANDOS_IPC + ESQUEMA_BD
├── src/                      # Frontend React 19 + TypeScript estricto + Vite
│   ├── componentes/          # Vistas operativas, login, modal supervisor y tests Vitest
│   ├── estilos/              # Tokens Papel/Obsidiana, layout base y @media print
│   └── lib/                  # Dinero/validación en paridad con Rust y wrappers IPC tipados
└── src-tauri/                # Backend nativo Tauri v2 (Rust edition 2021)
    ├── capabilities/         # Permisos mínimos concedidos a la ventana
    └── src/
        ├── actualizador/     # Verificación e instalación firmada con checkpoint WAL
        ├── arca/             # Certificados PEM, simulación homologación y base WSAA/WSFEv1/EMVCo
        ├── catalogo/         # Auxiliares, productos, precios/promos, balanzas y compras
        ├── comandos/         # Superficie #[tauri::command]
        ├── core/             # Dinero exacto (i64/i128), fechas locales y validaciones
        ├── db/               # SQLite WAL, migraciones 001–005, semilla y migrador legacy
        ├── impresion/        # Motor ESC/POS PC858 y etiquetas SVG EAN-13 / Code 128B
        ├── reportes/         # Reporte P&L, ranking ABC y respaldos manuales .sqlite.gz
        ├── seguridad/        # Argon2id, sesiones CSPRNG, permisos y auditoría
        └── transacciones/    # Carritos, caja, clientes, ventas, devoluciones y presupuestos
```

> **Prototipo histórico:** `legacy/blood-prototype/` fue retirado de `main` en Fase 6 y se conserva íntegro en el tag Git anotado **`archive/blood-prototype`** (apuntando al commit `bad3619`).

---

## Flujo de una venta atómica (ACID)

```mermaid
flowchart LR
    POS["POS Frontend\n(USB HID / Balanza / Manual)"] --> IPC["confirmar_venta\n(exigir_permiso: pos.sell)"]
    IPC --> TX["Transacción SQLite ACID"]
    TX --> STK["Descuenta stock +\nregistra kardex"]
    TX --> PAG["Guarda pagos N-mixtos\n+ impacto en caja"]
    TX --> CTA["Actualiza cta. cte.\nsi hay tramo fiado"]
    TX --> ARCA["Encola en cola_arca\n(solo homologación hoy)"]
    TX --> AUD["Auditoría inmutable\n(actor, rol, entidad)"]
    TX --> COMMIT["COMMIT + limpia carrito activo"]
```

---

## Aritmética monetaria y fiscal exacta

Regla arquitectónica del proyecto (con migración pendiente de formularios heredados en Fase 7):
- **`Centavos(i64)`**: importes monetarios (`$ 1.245,50` → `124550`).
- **`Milesimas(i64)`**: cantidades enteras o fraccionables (`1,500 kg` → `1500`).
- **`PuntosBase(u32)`**: porcentajes y alícuotas (`10,5% IVA` → `1050`, `21%` → `2100`, `100%` → `10000`).
- **Cálculos intermedios en `i128`** con redondeo *half-up*.
- **Paridad cliente/servidor**: `src/lib/dinero.ts` y `src/lib/validacion.ts` reflejan `src-tauri/src/core/dinero.rs` y `validacion.rs`. *(Vectores JSON compartidos planificados en Fase 9.)*

---

## Invariantes financieros (objetivo y deuda abierta en `v0.4.0`)

| Código | Garantía esperada | Estado real `v0.4.0` |
| --- | --- | --- |
| **`FIN-01`** | Una devolución en efectivo inserta un único registro `movimientos_caja(tipo='devolucion')`. | Implementado en turno abierto; falta rechazar/gestionar reembolso efectivo sin turno (`BE-10`, Fase 8). |
| **`FIN-02`** | `anular_venta` rechaza cualquier ticket con devoluciones previas. | Implementado; falta vincular anulación con `cola_arca` (Fase 10). |
| **`FIN-03`** | Devoluciones parciales prorratean descuentos/recargos/IVA. | Implementado en backend; falta validar `venta_item_id` duplicados (`BE-10`) y UI de cantidad parcial (`FE-19`). |
| **`FIN-08`** | Anulación de pagos de clientes enlaza por `referencia_id` exacto. | Implementado. |
| **`FIN-09`** | Vigencia de presupuestos sobre timestamps completos (`YYYY-MM-DD HH:MM`). | Implementado; falta impedir reapertura de presupuestos ya convertidos (Fase 8). |

---

## Persistencia SQLite WAL y deuda técnica conocida

- **Ubicación**: `%LOCALAPPDATA%\Mostrador\mostrador.sqlite` (sobrescribible con `MOSTRADOR_DATA_DIR`), evitando bloqueos de OneDrive. *(Fallback relativo `"data"` a eliminar en Fase 8.)*
- **Pragmas**: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`.
- **Dependencia**: `rusqlite 0.44.0` (`libsqlite3-sys 0.41.0`, SQLite bundled `3.55.0`) actualizado en Fase 6 para cerrar `RUSTSEC-2026-0459` (`CVE-2026-119375`).
- **Migraciones embebidas e idempotentes**:
  1. `001_esquema_inicial.sql` — Núcleo multirubro, FTS5, ventas, caja, compras y `cola_arca`.
  2. `002_seguridad_y_sesiones.sql` — Sesiones hash SHA-256, revocación y auditoría con entidad.
  3. `003_catalogo_precios_historial.sql` — `historial_precios` y `balanza_config`.
  4. `004_impresion_y_respaldos.sql` — `impresora_config` y `respaldo_config`.
  5. `005_arca_y_cobros_digitales.sql` — `arca_config`, `arca_tokens_ta` y `cobro_digital_config`.
- **Deuda técnica registrada (Fases 7–10)**:
  - **FTS5**: los triggers indexan `productos_fts`, pero las búsquedas actuales usan `LIKE '%q%'` (conexión real en Fase 8).
  - **Multirubro**: los 8 flags `mod_*` se almacenan en `perfil_comercio`, pero ni frontend ni comandos operativos los evalúan aún (Fases 7–8).
  - **ARCA / Cobros**: sin firma CMS/PKCS#7 ni cliente HTTP/SOAP todavía; `produccion` bloqueada en Fase 6; implementación real en Fase 10.
  - **Impresión USB Windows**: TCP 9100 funciona; `enviar_spooler_windows` usa PowerShell sobre recurso compartido y falla con USB locales sin compartir (reemplazo por `winspool.drv` en Fase 8).
  - **Respaldos**: coexisten `backups/*.db` y `respaldos/*.sqlite.gz`; solo copia manual, sin scheduler ni restauración (Fase 8).
  - **Cierre y actualizaciones**: checkpoint WAL limpio (`PRAGMA wal_checkpoint(TRUNCATE)`) antes de salir o reiniciar por actualización.

Referencia autogenerada: [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) y [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md).
