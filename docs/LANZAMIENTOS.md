# Guía de Lanzamientos y Actualizador Automático

Mostrador publica instaladores **Windows NSIS (`.exe`) firmados** junto con su firma `.sig`, `latest.json` y **`SHA256SUMS.txt`** desde GitHub Actions ([.github/workflows/release.yml](../.github/workflows/release.yml)).

Repositorio oficial: **`https://github.com/Mateo-Piedra22/Mostrador`**

---

## 1. Secretos de firma (configurados en GitHub)

Las claves **minisign** se generan **una sola vez** fuera del repositorio:
```powershell
pnpm exec tauri signer generate -w "$env:USERPROFILE\.tauri\mostrador.key"
```

| Secreto en GitHub Actions | Descripción |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Contenido completo de `%USERPROFILE%\.tauri\mostrador.key`. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Contraseña aleatoria que protege la clave privada. |

La clave pública correspondiente vive en `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`, junto con el endpoint oficial:
```text
https://github.com/Mateo-Piedra22/Mostrador/releases/latest/download/latest.json
```

> **Importante:** Nunca subas `mostrador.key` ni su contraseña al repositorio. Guardá una copia de respaldo cifrada fuera del equipo. Adicionalmente, podés incorporar un certificado **Authenticode** para firmar el binario Windows contra advertencias de SmartScreen.

---

## 2. CI continuo (`.github/workflows/ci.yml`)

En cada `push` y `pull_request` a `main`, `ci.yml` ejecuta **4 jobs paralelos** con Node **`22.22.2`** y acciones pineadas por SHA:
1. **`frontend`** (`ubuntu-latest`): `pnpm typecheck`, `pnpm lint`, **`pnpm test:coverage`** (Vitest con umbrales V8), `pnpm build`, `pnpm docs:verificar`, `node scripts/verificar-ui.mjs` y `node scripts/verificar-ipc.mjs`.
2. **`e2e`** (`ubuntu-latest`): `node scripts/verificar-ipc.mjs`, instala Chromium de Playwright, compila `dist/` y corre `pnpm exec playwright test` (`PW_SCREENSHOT_DIR: test-results`, `axe-core` WCAG 2.2 AA+, 6 combinaciones `tema × paleta`, responsive 4 viewports, `break-ui`, `@media print`, Fases 12–15 y `r5-blindaje.spec.ts`); sube artefactos con `if: failure()`.
3. **`rust`** (`windows-latest`): `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` y `cargo test --locked`.
4. **`seguridad`** (`ubuntu-latest`): `pnpm audit --audit-level=high` y `cargo audit --file src-tauri/Cargo.lock` con versión fijada **`cargo-audit@0.23.0`** (ambos bloqueantes).

*(Además, `.github/workflows/docs-auto.yml` verifica sincronización de `ESQUEMA_BD.md`, `COMANDOS_IPC.md` y versiones cuando cambian SQL, comandos o manifiestos.)*

---

## 3. Publicar una nueva versión (`vX.Y.Z`)

1. Actualizá el número de versión en los **archivos sincronizados**:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/Cargo.lock`
   - `src-tauri/tauri.conf.json`
   - `src/lib/version.ts` (`VERSION_APP`) y la entrada superior de `CHANGELOG.md`
2. Regenerá documentación si hubo cambios SQL o IPC y verificá todos los gates localmente:
   ```powershell
   pnpm docs:generar
   pnpm verificar:todo
   node scripts/verificar-ui.mjs
   pnpm test:coverage
   pnpm exec playwright test
   pnpm audit --audit-level=high
   cargo audit --file src-tauri/Cargo.lock   # opcional local; obligatorio en CI
   ```
3. Commiteá (Conventional Commits en español — recordá que `cliff.toml` usa `filter_unconventional = true`) y creá el tag anotado con prefijo `v`:
   ```powershell
   git add -A
   git commit -m "chore(release): preparar v0.9.0"
   git tag -a v0.9.0 -m "Mostrador v0.9.0"
   git push origin main --tags
   ```
4. El workflow **`release.yml`** (actions pineadas por SHA, Node **`22.22.2`**, `permissions: contents: read` por defecto) ejecuta **4 jobs paralelos de verificación** antes de compilar:
   - **`verificar-frontend`** (`ubuntu-latest`): `typecheck`, `lint`, `test:coverage`, `build`, `docs:verificar`, `verificar-ui.mjs` y `verificar-ipc.mjs`.
   - **`verificar-rust`** (`windows-latest`): `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` y `cargo test --locked`.
   - **`verificar-seguridad`** (`ubuntu-latest`): `pnpm audit --audit-level=high` y `cargo audit --file src-tauri/Cargo.lock` (`cargo-audit@0.23.0`, bloqueantes).
   - **`e2e`** (`ubuntu-latest`): `verificar-ipc.mjs`, Chromium de Playwright, `pnpm build` y `pnpm exec playwright test` (`PW_SCREENSHOT_DIR: test-results`, subida de artefactos con `if: failure()`).
5. Si los 4 aprueban, corre el job **`publicar`** (`windows-latest`, `permissions: contents: write` aislado):
   - Valida sincronización exacta entre `tag` (`vX.Y.Z`) y la versión de `package.json`, `Cargo.toml` y `tauri.conf.json`.
   - Genera notas de versión en español con `git-cliff` (`cliff.toml`).
   - Compila el instalador Windows NSIS y artefactos del actualizador (`tauri-action`, firmado con minisign).
   - En `push` de tag `v*` crea el release **como borrador por defecto** (`releaseDraft: true`) para evitar publicaciones automáticas accidentales; la promoción a release público se hace manualmente. En ejecución manual (`workflow_dispatch`) respeta `es_borrador` (también `true` por defecto).
   - Valida la estructura de `latest.json` (`version`, `pub_date`, `platforms["windows-x86_64"].{url,signature}`).
   - Calcula y sube **`SHA256SUMS.txt`** de los `.exe` y `.sig` generados.

`release.yml` fija `$ErrorActionPreference = 'Stop'` en todos los pasos `pwsh` para abortar ante errores nativos (`BED-092` resuelto en `v0.9.0`).

---

## 4. Verificación post-release

Comprobá que el endpoint del actualizador responda correctamente:
```powershell
Invoke-RestMethod "https://github.com/Mateo-Piedra22/Mostrador/releases/latest/download/latest.json"
```

En cualquier instalación de **Mostrador**, al pulsar **Buscar actualizaciones** en el menú de usuario:
1. Consulta `latest.json` y detecta si hay una versión superior.
2. Verifica la firma criptográfica minisign antes de instalar.
3. Crea un respaldo previo **`pre_update_*`**, ejecuta un **checkpoint limpio de SQLite WAL** y reinicia la aplicación sin perder datos. *(Rotación separada de `pre_update_*` / `pre_restore_*` planificada en `BED-070`.)*

---

## 5. Rollback ante actualización fallida

Si una actualización firmada instala pero la aplicación no arranca o falla la migración de esquema, volvé a la versión anterior restaurando el respaldo automático **`pre_update_<timestamp>.sqlite.gz`** que crea el actualizador antes de tocar la base.

> **Advertencia:** no borres nunca la carpeta `<dir_datos>\respaldos\` ni los archivos `pre_update_*.sqlite.gz`. Son la única vía de rollback si una actualización falla; conservá además una copia externa (por ejemplo, en un disco extraíble).

Pasos concretos (Windows):

1. **Cerrá Mostrador por completo** (verificá en el Administrador de tareas que no quede el proceso abierto).
2. Ubicá la carpeta de datos `<dir_datos>`: por defecto **`%LOCALAPPDATA%\Mostrador\Mostrador\data`** (o la ruta configurada en `MOSTRADOR_DATA_DIR`).
3. Entrá a **`<dir_datos>\respaldos\`** y localizá el respaldo previo a la actualización fallida, por ejemplo **`pre_update_2026-12-28T14-05-00.sqlite.gz`** (elegí el más reciente anterior al problema).
4. **Hacé una copia de seguridad** de la base actual `mostrador.db` (junto con `mostrador.db-wal` y `mostrador.db-shm`, si existen) en otra carpeta, por si necesitás diagnóstico posterior.
5. **Desinstalá la versión nueva** desde *Configuración de Windows → Aplicaciones* e instalá la **versión anterior del instalador** (`Mostrador_<versión_anterior>_x64-setup.exe` descargado desde GitHub Releases). No borres `<dir_datos>` durante la desinstalación.
6. Con la aplicación cerrada, **renombrá** la base actual `mostrador.db` a `mostrador.db.fallida` y eliminá/renombrá los archivos `mostrador.db-wal` y `mostrador.db-shm`.
7. **Descomprimí** el archivo `pre_update_<timestamp>.sqlite.gz` (por ejemplo con 7-Zip o `gzip -d`) y renombrá el `.sqlite` resultante a **`mostrador.db`** dentro de `<dir_datos>`.
8. Abrí la versión anterior de Mostrador, verificá que el estado del sistema indique integridad correcta y revisá las últimas ventas y el stock. Si todo está correcto, conservá el respaldo original y eliminá `mostrador.db.fallida` recién cuando estés seguro.

---

## 6. Pruebas externas y físicas previas a `v1.0.0` (fuera de CI)

Antes de etiquetar `v1.0.0` para uso comercial masivo, completá manualmente:
1. Emisión real de Factura A/B/C + NC (con IVA 21% y 10,5%) en **Homologación ARCA** con certificado propio y escaneo del QR `arca.gob.ar`.
2. Cobro real en **sandbox de Mercado Pago** (QR dinámico y Point) y cancelación.
3. Pago mínimo real con billetera digital sobre un QR **Transferencias 3.0** (`ar.com.coelsa`).
4. Prueba física en **impresora térmica USB Windows** (`winspool.drv` `58 mm`/`80 mm`) y apertura de cajón `ESC p`.
5. Prueba física con **pistola scanner USB/BT** (layout US sobre Windows `es-AR` y códigos GS1-128) y **celulares reales iOS/Android** sobre Vía A (`48731`) y Vía B (`48732`).
6. Activación de Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub.
