# Guía de Contribución — Mostrador

## Reglas Obligatorias
1. **Idioma 100% español (`es-AR`)** en código, comentarios, UI, documentación, plantillas y mensajes de commit.
2. **Conventional Commits en español**:
   - `feat(alcance): descripción`
   - `fix(alcance): descripción`
   - `sec(alcance): descripción`
   - `perf(alcance): descripción`
   - `refactor(alcance): descripción`
   - `docs: descripción`
   - `test: descripción`
   - `ci: descripción`
3. **Verificación previa al Pull Request**:
   ```powershell
   pnpm verificar:todo
   ```
4. Si modificás `src-tauri/src/db/sql/*.sql` o comandos `#[tauri::command]`, ejecutá `pnpm docs:generar` e incluí los `.md` actualizados en el commit.
