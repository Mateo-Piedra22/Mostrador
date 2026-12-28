/**
 * Generador y verificador automático de documentación técnica en español para Mostrador.
 *
 * Lee directamente la fuente de verdad:
 * - `src-tauri/src/db/sql/*.sql` → `docs/ESQUEMA_BD.md`
 * - `src-tauri/src/comandos/*.rs` y `src-tauri/src/actualizador/*.rs` → `docs/COMANDOS_IPC.md`
 * - Verifica sincronización de versión entre `package.json`, `Cargo.toml` y `tauri.conf.json`.
 *
 * Uso:
 *   node scripts/generar-docs.mjs          # Genera/actualiza los archivos
 *   node scripts/generar-docs.mjs --check  # Falla con código 1 si existe desfasaje (CI)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(__dirname, "..");
const MODO_CHECK = process.argv.includes("--check");

function leerTexto(rel) {
  return fs.readFileSync(path.join(RAIZ, rel), "utf8").replaceAll("\r\n", "\n");
}

function verificarVersiones() {
  const pkg = JSON.parse(leerTexto("package.json"));
  const tauriConf = JSON.parse(leerTexto("src-tauri/tauri.conf.json"));
  const cargoToml = leerTexto("src-tauri/Cargo.toml");
  const matchCargo = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
  const vCargo = matchCargo ? matchCargo[1] : null;
  const vPkg = pkg.version;
  const vTauri = tauriConf.version;

  if (!vCargo || vPkg !== vTauri || vPkg !== vCargo) {
    console.error(
      `[ERROR] Versiones desincronizadas: package.json=${vPkg}, tauri.conf.json=${vTauri}, Cargo.toml=${vCargo}`,
    );
    process.exit(1);
  }
  return vPkg;
}

function generarEsquemaBd() {
  const dirSql = path.join(RAIZ, "src-tauri/src/db/sql");
  const archivos = fs
    .readdirSync(dirSql)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const tablas = [];
  const indices = [];

  for (const archivo of archivos) {
    const contenido = fs.readFileSync(path.join(dirSql, archivo), "utf8").replaceAll("\r\n", "\n");
    const regexTabla = /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)[\s\S]*?\(([\s\S]*?)\);/g;
    let m;
    while ((m = regexTabla.exec(contenido)) !== null) {
      const nombre = m[1];
      const cuerpo = m[2];
      const columnas = [];
      for (const lineaRaw of cuerpo.split("\n")) {
        const linea = lineaRaw.trim().replace(/,$/, "");
        if (
          !linea ||
          linea.startsWith("--") ||
          /^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|content\s*=|content_rowid\s*=)/i.test(linea)
        ) {
          continue;
        }
        const partes = linea.split(/\s+/);
        const col = partes[0];
        const tipo = partes[1] ?? "VIRTUAL";
        columnas.push(`\`${col}\` (${tipo})`);
      }
      tablas.push({ archivo, nombre, columnas });
    }

    const regexIndice = /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)\s+ON\s+(\w+)\(([^)]+)\);/g;
    while ((m = regexIndice.exec(contenido)) !== null) {
      indices.push({ nombre: m[1], tabla: m[2], cols: m[3] });
    }
  }

  let md = `# Esquema de Base de Datos SQLite (WAL)\n\n`;
  md += `> **Archivo generado automáticamente** por \`scripts/generar-docs.mjs\`. No editar a mano.\n\n`;
  md += `- **Tablas totales**: ${tablas.length}\n`;
  md += `- **Índices explícitos**: ${indices.length}\n`;
  md += `- **Migraciones**: ${archivos.map((a) => `\`${a}\``).join(", ")}\n\n`;
  md += `## Tablas\n\n`;
  for (const t of tablas) {
    md += `### \`${t.nombre}\`\n`;
    md += `- Origen: \`${t.archivo}\`\n`;
    md += `- Columnas: ${t.columnas.join(", ")}\n\n`;
  }
  md += `## Índices\n\n`;
  md += `| Índice | Tabla | Columnas |\n`;
  md += `| --- | --- | --- |\n`;
  for (const idx of indices) {
    md += `| \`${idx.nombre}\` | \`${idx.tabla}\` | \`${idx.cols}\` |\n`;
  }
  return md;
}

function generarComandosIpc() {
  const carpetas = [
    "src-tauri/src/comandos",
    "src-tauri/src/actualizador",
  ];
  const fuentes = [];
  for (const carpeta of carpetas) {
    const abs = path.join(RAIZ, carpeta);
    if (!fs.existsSync(abs)) continue;
    for (const archivo of fs.readdirSync(abs).sort()) {
      if (archivo.endsWith(".rs")) {
        fuentes.push(`${carpeta}/${archivo}`);
      }
    }
  }
  const comandos = [];

  for (const rel of fuentes) {
    const lineas = leerTexto(rel).split("\n");
    for (let i = 0; i < lineas.length; i += 1) {
      if (lineas[i].trim() !== "#[tauri::command]") continue;
      // Extraer doc comments previos
      const docs = [];
      let j = i - 1;
      while (j >= 0 && lineas[j].trim().startsWith("///")) {
        docs.unshift(lineas[j].trim().replace(/^\/\/\/\s?/, ""));
        j -= 1;
      }
      // Leer firma completa incluyendo funciones de una sola línea
      let k = i + 1;
      let firma = "";
      while (k < lineas.length) {
        const linea = lineas[k].trim();
        firma += ` ${linea}`;
        if (linea.includes("{")) break;
        k += 1;
      }
      const matchFn = firma.match(/pub\s+(?:async\s+)?fn\s+(\w+)\s*\(/);
      const nombre = matchFn ? matchFn[1] : "desconocido";
      const esAsync = firma.includes("async fn");
      comandos.push({
        nombre,
        esAsync,
        origen: rel,
        descripcion: docs.join(" ") || "Sin descripción.",
      });
    }
  }

  let md = `# Comandos IPC (Tauri v2)\n\n`;
  md += `> **Archivo generado automáticamente** por \`scripts/generar-docs.mjs\`. No editar a mano.\n\n`;
  md += `| Comando | Tipo | Origen | Descripción |\n`;
  md += `| --- | --- | --- | --- |\n`;
  for (const c of comandos) {
    md += `| \`${c.nombre}\` | ${c.esAsync ? "Async" : "Sync"} | \`${c.origen}\` | ${c.descripcion} |\n`;
  }
  return md;
}

function escribirOVerificar(rel, contenidoEsperado) {
  const destino = path.join(RAIZ, rel);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const actual = fs.existsSync(destino) ? fs.readFileSync(destino, "utf8").replaceAll("\r\n", "\n") : null;
  if (MODO_CHECK) {
    if (actual !== contenidoEsperado) {
      console.error(`[DRIFT] ${rel} está desactualizado. Ejecutá: pnpm docs:generar`);
      return false;
    }
    return true;
  }
  fs.writeFileSync(destino, contenidoEsperado, "utf8");
  console.log(`[OK] Generado ${rel}`);
  return true;
}

const version = verificarVersiones();
const okEsquema = escribirOVerificar("docs/ESQUEMA_BD.md", generarEsquemaBd());
const okIpc = escribirOVerificar("docs/COMANDOS_IPC.md", generarComandosIpc());

if (MODO_CHECK) {
  if (!okEsquema || !okIpc) {
    process.exit(1);
  }
  console.log(`[OK] Documentación y versiones sincronizadas (v${version}).`);
}
