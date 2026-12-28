# Guía de Lanzamientos y Actualizador Automático

Mostrador publica instaladores **Windows NSIS (`.exe`) firmados** junto con `latest.json` y `SHA256SUMS.txt` desde GitHub Actions (`.github/workflows/release.yml`).

## 1. Configuración única de claves de firma (Tauri Updater)
Generá el par de claves minisign fuera del repositorio:
```powershell
pnpm tauri signer generate -w "$env:USERPROFILE\.tauri\mostrador.key"
```
1. Pegá la **clave pública** generada dentro de `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.
2. Cargá la **clave privada** como secreto en GitHub: `TAURI_SIGNING_PRIVATE_KEY`.
3. Si definiste contraseña, cargala como secreto `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

> **Importante:** Nunca subas el archivo `mostrador.key` al repositorio.

## 2. Publicar una nueva versión
1. Actualizá el número de versión en los **tres** archivos sincronizados:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/tauri.conf.json`
2. Verificá todo localmente: `pnpm verificar:todo`.
3. Creá y subí el tag semántico:
   ```powershell
   git tag v0.5.0
   git push origin main --tags
   ```
4. GitHub Actions genera automáticamente el changelog con `git-cliff`, compila el instalador NSIS firmado, calcula `SHA256SUMS.txt` y publica `latest.json`.
5. Las terminales de Mostrador detectan la nueva versión desde el botón **Buscar actualizaciones** (y el banner de aviso), realizan un checkpoint limpio de SQLite WAL y reinician de forma segura.
