# Arquitectura Técnica — Mostrador (ArgenPOS Lite Local)

## Estructura del repositorio

```text
Mostrador/
├── assets/                   # Isotipo SVG maestro (logo-mostrador.svg)
├── docs/                     # Guía de usuario, lanzamientos y docs generados
├── fixtures/                 # Fixture real anonimizado del prototipo Blood (v7)
├── legacy/blood-prototype/   # Resguardo histórico del prototipo inicial
├── scripts/                  # Generador de iconos PNG/ICO y docs/COMANDOS_IPC + ESQUEMA_BD
├── src/                      # Frontend React 19 + TypeScript estricto + Vite
│   ├── componentes/          # Vistas operativas, login, modal supervisor y tests Vitest
│   ├── estilos/              # Tokens Papel/Obsidiana WCAG 2.2, responsive y @media print
│   └── lib/                  # Dinero/validación en paridad con Rust y wrappers IPC tipados
└── src-tauri/                # Backend nativo Tauri v2 (Rust edition 2021)
    ├── capabilities/         # Permisos mínimos concedidos a la ventana
    └── src/
        ├── actualizador/     # Verificación e instalación firmada con checkpoint WAL
        ├── arca/             # Certificados PEM, WSAA, WSFEv1, QR fiscal y QR EMVCo/MP
        ├── catalogo/         # Auxiliares, productos, precios/promos, balanzas y compras
        ├── comandos/         # Superficie #[tauri::command] protegida por RBAC
        ├── core/             # Dinero exacto (i64/i128), fechas locales y validaciones
        ├── db/               # SQLite WAL, migraciones 001–005, semilla y migrador legacy
        ├── impresion/        # Motor ESC/POS PC858 y etiquetas SVG EAN-13 / Code 128B
        ├── reportes/         # Reporte P&L real, ranking ABC y respaldos .sqlite.gz
        ├── seguridad/        # Argon2id, sesiones CSPRNG, permisos y auditoría inmutable
        └── transacciones/    # Carritos, caja, clientes, ventas, devoluciones y presupuestos
```

---

## Flujo de una venta atómica (ACID)

```mermaid
flowchart LR
    POS["POS Frontend\n(USB HID / Balanza / Manual)"] --> IPC["confirmar_venta\n(exigir_permiso: pos.sell)"]
    IPC --> TX["Transacción SQLite ACID"]
    TX --> STK["Descuenta stock +\nregistra kardex"]
    TX --> PAG["Guarda pagos N-mixtos\n+ impacto en caja"]
    TX --> CTA["Actualiza cta. cte.\nsi hay tramo fiado"]
    TX --> ARCA["Encola en cola_arca\n(si ARCA habilitado)"]
    TX --> AUD["Auditoría inmutable\n(actor, rol, entidad)"]
    TX --> COMMIT["COMMIT + limpia carrito activo"]
```

---

## Aritmética monetaria y fiscal exacta

Está prohibido usar números de punto flotante (`f32`/`f64`) para dinero, cantidades o alícuotas:
- **`Centavos(i64)`**: importes monetarios (`$ 1.245,50` → `124550`).
- **`Milesimas(i64)`**: cantidades enteras o fraccionables (`1,500 kg` → `1500`).
- **`PuntosBase(u32)`**: porcentajes y alícuotas (`10,5% IVA` → `1050`, `21%` → `2100`, `100%` → `10000`).
- **Cálculos intermedios en `i128`** con redondeo *half-up*.
- **Paridad cliente/servidor**: `src/lib/dinero.ts` y `src/lib/validacion.ts` comparten vectores de prueba idénticos con `src-tauri/src/core/dinero.rs` y `validacion.rs`.

---

## Invariantes financieros garantizados

| Código | Garantía |
| --- | --- |
| **`FIN-01`** | Una devolución en efectivo inserta un único registro `movimientos_caja(tipo='devolucion')`. El cálculo de totales del turno nunca descuenta devoluciones dos veces. |
| **`FIN-02`** | `anular_venta` rechaza cualquier ticket que ya tenga devoluciones registradas. |
| **`FIN-03`** | Las devoluciones parciales prorratean descuentos, recargos e IVA contra `venta.total_centavos`, admiten cualquier medio activo y registran movimiento en cuenta corriente si fue `fiado`. |
| **`FIN-08`** | La anulación de pagos de clientes enlaza por `referencia_id` exacto y genera contra-asiento (nunca empareja por timestamp o monto). |
| **`FIN-09`** | El cálculo de vigencia de presupuestos (`dias_hasta_vencimiento`) opera sobre timestamps completos (`YYYY-MM-DD HH:MM`). |

---

## Persistencia SQLite WAL y migraciones

- **Ubicación**: `%LOCALAPPDATA%\Mostrador\mostrador.sqlite` (sobrescribible con `MOSTRADOR_DATA_DIR`), evitando bloqueos de OneDrive.
- **Pragmas**: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`.
- **Migraciones embebidas e idempotentes**:
  1. `001_esquema_inicial.sql` — Núcleo multirubro, FTS5, ventas, caja, compras y `cola_arca`.
  2. `002_seguridad_y_sesiones.sql` — Sesiones hash SHA-256, revocación y auditoría con entidad.
  3. `003_catalogo_precios_historial.sql` — `historial_precios` y `balanza_config`.
  4. `004_impresion_y_respaldos.sql` — `impresora_config` y `respaldo_config`.
  5. `005_arca_y_cobros_digitales.sql` — `arca_config`, `arca_tokens_ta` y `cobro_digital_config`.
- **Cierre y actualizaciones**: antes de salir o reiniciar por actualización se ejecuta checkpoint WAL limpio (`PRAGMA wal_checkpoint(TRUNCATE)`).
- **Respaldos**: copia consistente en caliente vía `rusqlite::backup::Backup` comprimida con `flate2` (`.sqlite.gz`) y rotación por retención.

Referencia autogenerada: [docs/ESQUEMA_BD.md](docs/ESQUEMA_BD.md) y [docs/COMANDOS_IPC.md](docs/COMANDOS_IPC.md).
