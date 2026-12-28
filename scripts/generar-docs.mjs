/**
 * Generador y verificador automático de documentación técnica en español para Mostrador.
 *
 * Lee directamente la fuente de verdad:
 * - `src-tauri/src/db/sql/*.sql` → `docs/ESQUEMA_BD.md`
 *   (tablas, columnas incluidas migraciones `ALTER TABLE ... ADD COLUMN`,
 *    constraints de tabla/columna, índices regulares y `UNIQUE`, y triggers).
 * - `src-tauri/src/comandos/*.rs`, `src-tauri/src/actualizador/*.rs` y
 *   `src-tauri/src/lib.rs` (`tauri::generate_handler![]`) → `docs/COMANDOS_IPC.md`
 *   (cruce 1:1 de comandos registrados y permiso/autenticación RBAC detectada).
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

function escaparCeldaMd(texto) {
  return texto.replaceAll("|", "\\|").replace(/\s+/g, " ").trim();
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

/**
 * Divide el cuerpo interno de un `CREATE TABLE (...)` respetando paréntesis anidados
 * y comillas simples para no partir expresiones `CHECK (...)` ni `DEFAULT '...'`.
 */
function dividirDefinicionesSql(cuerpo) {
  const partes = [];
  let actual = "";
  let profundidad = 0;
  let enComillaSimple = false;

  for (let i = 0; i < cuerpo.length; i += 1) {
    const ch = cuerpo[i];
    if (ch === "'" && cuerpo[i - 1] !== "\\") {
      enComillaSimple = !enComillaSimple;
      actual += ch;
      continue;
    }
    if (!enComillaSimple) {
      if (ch === "(") profundidad += 1;
      else if (ch === ")" && profundidad > 0) profundidad -= 1;
      else if (ch === "," && profundidad === 0) {
        partes.push(actual);
        actual = "";
        continue;
      }
    }
    actual += ch;
  }
  if (actual.trim()) partes.push(actual);
  return partes;
}

function limpiarComentariosLineaSql(bloque) {
  return bloque
    .split("\n")
    .map((linea) => {
      const t = linea.trim();
      if (t.startsWith("--")) return "";
      return t;
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

function parsearColumnaSql(def, origen) {
  const match = def.match(/^("?[\w]+"?)\s+([A-Z]+)(?:\s*\([^)]*\))?(?:\s+(.*))?$/i);
  if (!match) {
    const soloNombre = def.split(/\s+/)[0];
    return {
      nombre: soloNombre.replaceAll('"', ""),
      tipo: "VIRTUAL",
      atributos: "",
      origen,
    };
  }
  return {
    nombre: match[1].replaceAll('"', ""),
    tipo: match[2].toUpperCase(),
    atributos: (match[3] ?? "").trim(),
    origen,
  };
}

function generarEsquemaBd() {
  const dirSql = path.join(RAIZ, "src-tauri/src/db/sql");
  const archivos = fs
    .readdirSync(dirSql)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const tablas = [];
  const mapaTablas = new Map();
  const indices = [];
  const triggers = [];

  for (const archivo of archivos) {
    const contenido = fs
      .readFileSync(path.join(dirSql, archivo), "utf8")
      .replaceAll("\r\n", "\n");

    const regexTabla =
      /CREATE\s+(VIRTUAL\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)[\s\S]*?\(([\s\S]*?)\);/gi;
    let m;
    while ((m = regexTabla.exec(contenido)) !== null) {
      const esVirtual = Boolean(m[1]);
      const nombre = m[2];
      const cuerpo = m[3];
      const columnas = [];
      const constraints = [];

      for (const defRaw of dividirDefinicionesSql(cuerpo)) {
        const def = limpiarComentariosLineaSql(defRaw);
        if (!def) continue;
        if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(def)) {
          constraints.push(def);
          continue;
        }
        if (/^(content|content_rowid|tokenize)\s*=/i.test(def)) {
          constraints.push(def);
          continue;
        }
        columnas.push(parsearColumnaSql(def, archivo));
      }

      const tabla = { archivo, nombre, esVirtual, columnas, constraints };
      tablas.push(tabla);
      mapaTablas.set(nombre, tabla);
    }

    const regexAlter =
      /ALTER\s+TABLE\s+(\w+)\s+ADD\s+(?:COLUMN\s+)?([^;]+);/gi;
    while ((m = regexAlter.exec(contenido)) !== null) {
      const nombreTabla = m[1];
      const defCol = limpiarComentariosLineaSql(m[2]);
      const tabla = mapaTablas.get(nombreTabla);
      if (tabla && defCol) {
        tabla.columnas.push(parsearColumnaSql(defCol, archivo));
      }
    }

    const regexIndice =
      /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)\s+ON\s+(\w+)\(([^)]+)\);/gi;
    while ((m = regexIndice.exec(contenido)) !== null) {
      indices.push({
        unico: Boolean(m[1]),
        nombre: m[2],
        tabla: m[3],
        cols: m[4].trim(),
        archivo,
      });
    }

    const regexTrigger =
      /CREATE\s+TRIGGER\s+IF\s+NOT\s+EXISTS\s+(\w+)\s+(BEFORE|AFTER|INSTEAD\s+OF)\s+(INSERT|UPDATE|DELETE)(?:\s+OF\s+[\w,\s]+)?\s+ON\s+(\w+)/gi;
    while ((m = regexTrigger.exec(contenido)) !== null) {
      triggers.push({
        nombre: m[1],
        momento: m[2].toUpperCase(),
        evento: m[3].toUpperCase(),
        tabla: m[4],
        archivo,
      });
    }
  }

  const totalColumnas = tablas.reduce((acc, t) => acc + t.columnas.length, 0);
  const totalConstraints = tablas.reduce((acc, t) => acc + t.constraints.length, 0);
  const totalIndicesUnicos = indices.filter((i) => i.unico).length;

  let md = `# Esquema de Base de Datos SQLite (WAL)\n\n`;
  md += `> **Archivo generado automáticamente** por \`scripts/generar-docs.mjs\`. No editar a mano.\n\n`;
  md += `- **Tablas totales**: ${tablas.length}\n`;
  md += `- **Columnas totales (incluye \`ALTER TABLE\`)**: ${totalColumnas}\n`;
  md += `- **Constraints de tabla / FTS5**: ${totalConstraints}\n`;
  md += `- **Índices explícitos**: ${indices.length} (${totalIndicesUnicos} \`UNIQUE\`)\n`;
  md += `- **Triggers**: ${triggers.length}\n`;
  md += `- **Migraciones**: ${archivos.map((a) => `\`${a}\``).join(", ")}\n\n`;

  md += `## Tablas\n\n`;
  for (const t of tablas) {
    const tipoTabla = t.esVirtual ? " *(virtual FTS5)*" : "";
    md += `### \`${t.nombre}\`${tipoTabla}\n`;
    md += `- Origen: \`${t.archivo}\`\n`;
    const colsTexto = t.columnas.map((c) => {
      const extraMigracion = c.origen !== t.archivo ? ` *(agregada en \`${c.origen}\`)*` : "";
      const extraAttrs = c.atributos ? ` — \`${escaparCeldaMd(c.atributos)}\`` : "";
      return `\`${c.nombre}\` (${c.tipo})${extraAttrs}${extraMigracion}`;
    });
    md += `- Columnas (${t.columnas.length}): ${colsTexto.join("; ")}\n`;
    if (t.constraints.length > 0) {
      md += `- Constraints: ${t.constraints.map((c) => `\`${escaparCeldaMd(c)}\``).join("; ")}\n`;
    }
    md += `\n`;
  }

  md += `## Índices\n\n`;
  md += `| Índice | Tipo | Tabla | Columnas | Migración |\n`;
  md += `| --- | --- | --- | --- | --- |\n`;
  for (const idx of indices) {
    md += `| \`${idx.nombre}\` | ${idx.unico ? "UNIQUE" : "INDEX"} | \`${idx.tabla}\` | \`${escaparCeldaMd(idx.cols)}\` | \`${idx.archivo}\` |\n`;
  }

  md += `\n## Triggers\n\n`;
  md += `| Trigger | Momento | Evento | Tabla | Migración |\n`;
  md += `| --- | --- | --- | --- | --- |\n`;
  for (const trg of triggers) {
    md += `| \`${trg.nombre}\` | ${trg.momento} | ${trg.evento} | \`${trg.tabla}\` | \`${trg.archivo}\` |\n`;
  }

  return md;
}

function extraerCuerpoFuncion(texto, inicioLlave) {
  let profundidad = 0;
  let enCadena = false;
  let enComentarioLinea = false;
  for (let i = inicioLlave; i < texto.length; i += 1) {
    const ch = texto[i];
    const sig = texto[i + 1];
    if (enComentarioLinea) {
      if (ch === "\n") enComentarioLinea = false;
      continue;
    }
    if (!enCadena && ch === "/" && sig === "/") {
      enComentarioLinea = true;
      i += 1;
      continue;
    }
    if (ch === '"' && texto[i - 1] !== "\\") {
      enCadena = !enCadena;
      continue;
    }
    if (enCadena) continue;
    if (ch === "{") profundidad += 1;
    else if (ch === "}") {
      profundidad -= 1;
      if (profundidad === 0) return texto.slice(inicioLlave, i + 1);
    }
  }
  return texto.slice(inicioLlave);
}

function detectarAutorizacion(cuerpo, nombre) {
  const permisos = new Set();
  const regexPermiso = /exigir_permiso\([^,]+,[^,]+,\s*"([^"]+)"\s*\)/g;
  let m;
  while ((m = regexPermiso.exec(cuerpo)) !== null) {
    permisos.add(`\`${m[1]}\``);
  }
  if (permisos.size > 0) {
    return Array.from(permisos).join(", ");
  }
  if (/autorizar_supervisor\s*\(/.test(cuerpo)) return "PIN de supervisor";
  if (/resolver_sesion\s*\(/.test(cuerpo)) return "Sesión activa";
  if (/iniciar_sesion\s*\(/.test(cuerpo)) return "Público (login + rate-limit)";
  if (/cerrar_sesion\s*\(/.test(cuerpo)) return "Token de sesión";
  if (nombre === "obtener_estado_sistema" || nombre === "obtener_preset_rubro") {
    return "Sin auth (lectura básica)";
  }
  if (nombre === "listar_catalogo_permisos" || nombre === "listar_usuarios_login") {
    return "Público (pantalla de login)";
  }
  if (nombre === "listar_medios_pago" || nombre === "listar_denominaciones_efectivo") {
    return "Sin auth (catálogo operativo)";
  }
  if (nombre === "verificar_actualizacion" || nombre === "instalar_actualizacion") {
    return "Sin auth (pendiente hardening)";
  }
  return "Sin `exigir_permiso` explícito";
}

function leerComandosRegistradosLibRs() {
  const contenido = leerTexto("src-tauri/src/lib.rs");
  const match = contenido.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
  if (!match) {
    console.error("[ERROR] No se encontró tauri::generate_handler![] en src-tauri/src/lib.rs");
    process.exit(1);
  }
  const registrados = [];
  for (const lineaRaw of match[1].split("\n")) {
    const limpia = lineaRaw.replace(/\/\/.*$/, "").replace(/,$/, "").trim();
    if (!limpia) continue;
    const segmentos = limpia.split("::");
    registrados.push({
      ruta: limpia,
      nombre: segmentos[segmentos.length - 1],
    });
  }
  return registrados;
}

function generarComandosIpc() {
  const carpetas = ["src-tauri/src/comandos", "src-tauri/src/actualizador"];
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

  const registrados = leerComandosRegistradosLibRs();
  const nombresRegistrados = new Set(registrados.map((r) => r.nombre));
  const duplicados = [];
  const vistos = new Set();
  for (const r of registrados) {
    if (vistos.has(r.nombre)) duplicados.push(r.ruta);
    vistos.add(r.nombre);
  }

  const comandos = [];
  for (const rel of fuentes) {
    const texto = leerTexto(rel);
    const regexCmd = /#\[tauri::command(?:\([^)]*\))?\]/g;
    let m;
    while ((m = regexCmd.exec(texto)) !== null) {
      const idxAttr = m.index;
      // Extraer doc comments inmediatos previos (saltando otros atributos #[...])
      const prefijo = texto.slice(0, idxAttr).split("\n");
      const docs = [];
      for (let j = prefijo.length - 1; j >= 0; j -= 1) {
        const l = prefijo[j].trim();
        if (!l || l.startsWith("#[")) continue;
        if (l.startsWith("///")) {
          docs.unshift(l.replace(/^\/\/\/\s?/, ""));
          continue;
        }
        break;
      }

      // Buscar la firma `pub [async] fn` saltando atributos intermedios
      const resto = texto.slice(idxAttr + m[0].length);
      const matchFn = resto.match(/pub\s+(async\s+)?fn\s+(\w+)\s*\(/);
      if (!matchFn || matchFn.index === undefined) continue;
      const esAsync = Boolean(matchFn[1]);
      const nombre = matchFn[2];
      const posLlave = resto.indexOf("{", matchFn.index);
      const cuerpo = posLlave >= 0 ? extraerCuerpoFuncion(resto, posLlave) : "";
      const auth = detectarAutorizacion(cuerpo, nombre);

      comandos.push({
        nombre,
        esAsync,
        origen: rel,
        registrado: nombresRegistrados.has(nombre),
        auth,
        descripcion: escaparCeldaMd(docs.join(" ")) || "Sin descripción.",
      });
    }
  }

  const nombresDeclarados = new Set(comandos.map((c) => c.nombre));
  const noRegistrados = comandos.filter((c) => !c.registrado).map((c) => c.nombre);
  const faltantesEnFuente = registrados
    .filter((r) => !nombresDeclarados.has(r.nombre))
    .map((r) => r.ruta);

  let md = `# Comandos IPC (Tauri v2)\n\n`;
  md += `> **Archivo generado automáticamente** por \`scripts/generar-docs.mjs\`. No editar a mano.\n\n`;
  md += `- **Comandos declarados**: ${comandos.length}\n`;
  md += `- **Comandos registrados en \`src-tauri/src/lib.rs\`**: ${registrados.length}\n\n`;
  md += `| Comando | Tipo | Registrado | Permiso / Auth | Origen | Descripción |\n`;
  md += `| --- | --- | :---: | --- | --- | --- |\n`;
  for (const c of comandos) {
    md += `| \`${c.nombre}\` | ${c.esAsync ? "Async" : "Sync"} | ${c.registrado ? "Sí" : "NO"} | ${escaparCeldaMd(c.auth)} | \`${c.origen}\` | ${c.descripcion} |\n`;
  }

  return {
    md,
    erroresCruce: {
      duplicados,
      noRegistrados,
      faltantesEnFuente,
    },
  };
}

function escribirOVerificar(rel, contenidoEsperado) {
  const destino = path.join(RAIZ, rel);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const actual = fs.existsSync(destino)
    ? fs.readFileSync(destino, "utf8").replaceAll("\r\n", "\n")
    : null;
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
const { md: mdIpc, erroresCruce } = generarComandosIpc();
const okIpc = escribirOVerificar("docs/COMANDOS_IPC.md", mdIpc);

const hayErroresCruce =
  erroresCruce.duplicados.length > 0 ||
  erroresCruce.noRegistrados.length > 0 ||
  erroresCruce.faltantesEnFuente.length > 0;

if (erroresCruce.duplicados.length > 0) {
  console.error(`[ERROR] Comandos duplicados en lib.rs: ${erroresCruce.duplicados.join(", ")}`);
}
if (erroresCruce.noRegistrados.length > 0) {
  console.error(
    `[ERROR] Comandos #[tauri::command] sin registrar en lib.rs: ${erroresCruce.noRegistrados.join(", ")}`,
  );
}
if (erroresCruce.faltantesEnFuente.length > 0) {
  console.error(
    `[ERROR] Entradas en generate_handler![] sin definición #[tauri::command]: ${erroresCruce.faltantesEnFuente.join(", ")}`,
  );
}

if (hayErroresCruce) {
  process.exit(1);
}

if (MODO_CHECK) {
  if (!okEsquema || !okIpc) {
    process.exit(1);
  }
  console.log(`[OK] Documentación y versiones sincronizadas (v${version}).`);
}
