# Guía de Lanzamientos y Actualizador Automático

Mostrador publica instaladores **Windows NSIS (`.exe`) firmados** junto con su firma `.sig`, `latest.json` y **`SHA256SUMS.txt`** desde GitHub Actions ([.github/workflows/release.yml](../.github/workflows/release.yml)).

Repositorio oficial: **`https://github.com/Mateo-Piedra22/Mostrador`**

---

## 1. Secretos de firma (ya configurados en GitHub)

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

> **Importante:** Nunca subas `mostrador.key` ni su contraseña al repositorio. Guardá una copia de respaldo cifrada fuera del equipo.

---

## 2. Publicar una nueva versión (`vX.Y.Z`)

1. Actualizá el número de versión en los **tres** archivos sincronizados:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/tauri.conf.json`
2. Regenerá documentación si hubo cambios SQL o IPC y verificá todo localmente:
   ```powershell
   pnpm docs:generar
   pnpm verificar:todo
   ```
3. Commiteá y creá el tag anotado con prefijo `v`:
   ```powershell
   git add -A
   git commit -m "chore(release): preparar v0.5.0"
   git tag -a v0.5.0 -m "Mostrador v0.5.0"
   git push origin main --tags
   ```
4. GitHub Actions automáticamente:
   - Verifica `pnpm docs:verificar`.
   - Genera las notas de versión en español con `git-cliff` (`cliff.toml`).
   - Compila el instalador Windows NSIS en `windows-latest`, lo firma con minisign y publica el Release junto con `latest.json`.
   - Calcula y adjunta **`SHA256SUMS.txt`** con los hashes SHA-256 de `.exe` y `.sig`.

---

## 3. Verificación post-release

Comprobá que el endpoint del actualizador responda correctamente:
```powershell
Invoke-RestMethod "https://github.com/Mateo-Piedra22/Mostrador/releases/latest/download/latest.json"
```

En cualquier instalación de **Mostrador**, al pulsar **Buscar actualizaciones** en la barra superior:
1. Consulta `latest.json` y detecta si hay una versión superior.
2. Verifica la firma criptográfica minisign antes de instalar.
3. Ejecuta un **checkpoint limpio de SQLite WAL** y reinicia la aplicación sin perder datos.
