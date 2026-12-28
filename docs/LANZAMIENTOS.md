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

## 2. Publicar una nueva versión (`vX.Y.Z`)

1. Actualizá el número de versión en los **tres** archivos sincronizados:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/tauri.conf.json`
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
3. Commiteá y creá el tag anotado con prefijo `v`:
   ```powershell
   git add -A
   git commit -m "chore(release): preparar v0.5.0"
   git tag -a v0.5.0 -m "Mostrador v0.5.0"
   git push origin main --tags
   ```
4. El workflow `release.yml` (actions pineadas por SHA en Node 24, `permissions: contents: read` por defecto) ejecuta:
   - **Job `verificar` obligatorio**: `typecheck`, `lint`, `test`, `build`, `docs:verificar`, `pnpm audit --audit-level=high` (bloqueante), `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --locked` y `cargo audit --file src-tauri/Cargo.lock` (bloqueante).
   - Validación de coincidencia `tag == v<version>` en `package.json`, `Cargo.toml` y `tauri.conf.json`.
   - **Job `publicar`** (`contents: write` aislado): notas en español con `git-cliff` (`cliff.toml` con URLs absolutas a GitHub), compilación Windows NSIS firmada con minisign, publicación del Release (o borrador si se dispara vía `workflow_dispatch` con `es_borrador: true`) y subida de `latest.json` + **`SHA256SUMS.txt`**.

---

## 3. Verificación post-release

Comprobá que el endpoint del actualizador responda correctamente:
```powershell
Invoke-RestMethod "https://github.com/Mateo-Piedra22/Mostrador/releases/latest/download/latest.json"
```

En cualquier instalación de **Mostrador**, al pulsar **Buscar actualizaciones** en el menú de usuario:
1. Consulta `latest.json` y detecta si hay una versión superior.
2. Verifica la firma criptográfica minisign antes de instalar.
3. Ejecuta un **checkpoint limpio de SQLite WAL** y reinicia la aplicación sin perder datos.

---

## 4. Pruebas externas previas a `v1.0.0` (fuera de CI)

Antes de etiquetar una versión `v1.0.0` para uso comercial masivo, completá manualmente:
1. Emisión real de Factura A/B/C + NC en **Homologación ARCA** con certificado propio y escaneo del QR `arca.gob.ar`.
2. Cobro real en **sandbox de Mercado Pago** (QR dinámico y Point) y cancelación.
3. Pago mínimo real con billetera digital sobre un QR **Transferencias 3.0** (`ar.com.coelsa`).
4. Prueba física en **impresora térmica USB Windows** (`winspool.drv` `58 mm`/`80 mm`) y apertura de cajón `ESC p`.
5. Activación de Ruleset / Branch Protection en `main` y `dependabot_security_updates` en GitHub.
