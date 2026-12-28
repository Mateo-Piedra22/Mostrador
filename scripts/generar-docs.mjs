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
 * - Verifica sincronización de versión entre `package.json`, `Cargo.toml`, `tauri.conf.json`,
 *   `src/lib/version.ts` (`VERSION_APP`) y la última versión de `CHANGELOG.md`.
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

  const versionTs = leerTexto("src/lib/version.ts");
  const matchVersionTs = versionTs.match(/export\s+const\s+VERSION_APP\s*=\s*"([^"]+)"/);
  const vVersionTs = matchVersionTs ? matchVersionTs[1] : null;

  const changelog = leerTexto("CHANGELOG.md");
  const matchChangelog = changelog.match(/^##\s+\[(\d+\.\d+\.\d+)\]/m);
  const vChangelog = matchChangelog ? matchChangelog[1] : null;

  if (
    !vCargo ||
    !vVersionTs ||
    !vChangelog ||
    vPkg !== vTauri ||
    vPkg !== vCargo ||
    vPkg !== vVersionTs ||
    vPkg !== vChangelog
  ) {
    console.error(
      `[ERROR] Versiones desincronizadas: package.json=${vPkg}, tauri.conf.json=${vTauri}, Cargo.toml=${vCargo}, src/lib/version.ts=${vVersionTs}, CHANGELOG.md=${vChangelog}`,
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

function normalizarColumnaSql(col) {
  return col
    .replaceAll('"', "")
    .replace(/\b(?:ASC|DESC|COLLATE\s+\w+)\b/gi, "")
    .trim()
    .toLowerCase();
}

function parsearReferenciaFk(texto) {
  const m = texto.match(/REFERENCES\s+("?\w+"?)\s*\(([^)]+)\)/i);
  if (!m) return null;
  return {
    refTabla: m[1].replaceAll('"', ""),
    refCols: m[2]
      .split(",")
      .map((c) => c.replaceAll('"', "").trim())
      .filter(Boolean),
  };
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
  const clavesForaneas = [];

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
          const fkTabla = def.match(/FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+("?\w+"?)\s*\(([^)]+)\)/i);
          if (fkTabla) {
            clavesForaneas.push({
              tabla: nombre,
              cols: fkTabla[1].split(",").map((c) => c.replaceAll('"', "").trim()).filter(Boolean),
              refTabla: fkTabla[2].replaceAll('"', ""),
              refCols: fkTabla[3].split(",").map((c) => c.replaceAll('"', "").trim()).filter(Boolean),
              archivo,
            });
          }
          continue;
        }
        if (/^(content|content_rowid|tokenize)\s*=/i.test(def)) {
          constraints.push(def);
          continue;
        }
        const col = parsearColumnaSql(def, archivo);
        columnas.push(col);
        const fkInline = parsearReferenciaFk(col.atributos);
        if (fkInline) {
          clavesForaneas.push({
            tabla: nombre,
            cols: [col.nombre],
            refTabla: fkInline.refTabla,
            refCols: fkInline.refCols,
            archivo,
          });
        }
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
        const col = parsearColumnaSql(defCol, archivo);
        tabla.columnas.push(col);
        const fkAlter = parsearReferenciaFk(col.atributos);
        if (fkAlter) {
          clavesForaneas.push({
            tabla: nombreTabla,
            cols: [col.nombre],
            refTabla: fkAlter.refTabla,
            refCols: fkAlter.refCols,
            archivo,
          });
        }
      }
    }

    const regexIndice =
      /CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)\s+ON\s+(\w+)\s*\(([^)]+)\)(?:\s+WHERE\s+([^;]+))?;/gi;
    while ((m = regexIndice.exec(contenido)) !== null) {
      indices.push({
        unico: Boolean(m[1]),
        nombre: m[2],
        tabla: m[3],
        cols: m[4].trim(),
        filtroWhere: (m[5] ?? "").replace(/\s+/g, " ").trim(),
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

    // Reconstrucción SQLite (`DROP TABLE old; ALTER TABLE tmp RENAME TO old;`).
    const regexRename = /ALTER\s+TABLE\s+(\w+)\s+RENAME\s+TO\s+(\w+)\s*;/gi;
    while ((m = regexRename.exec(contenido)) !== null) {
      const origen = m[1];
      const destino = m[2];
      const tablaNueva = mapaTablas.get(origen);
      if (!tablaNueva) continue;
      // Elimina la definición vieja de `destino` y sus FKs previas.
      const idxVieja = tablas.findIndex((t) => t.nombre === destino);
      if (idxVieja >= 0) tablas.splice(idxVieja, 1);
      for (let k = clavesForaneas.length - 1; k >= 0; k -= 1) {
        if (clavesForaneas[k].tabla === destino) clavesForaneas.splice(k, 1);
      }
      // Renombra `origen` -> `destino` tanto en tabla como en sus FKs.
      mapaTablas.delete(origen);
      tablaNueva.nombre = destino;
      mapaTablas.set(destino, tablaNueva);
      for (const fk of clavesForaneas) {
        if (fk.tabla === origen) fk.tabla = destino;
      }
    }
  }

  // Deduplica índices por nombre conservando la última definición (reconstrucciones SQLite).
  const indicesUnicos = new Map();
  for (const idx of indices) {
    indicesUnicos.set(idx.nombre, idx);
  }
  indices.length = 0;
  indices.push(...indicesUnicos.values());

  // Columnas idempotentes y migraciones registradas en `schema_migrations` desde `migraciones.rs`.
  const migracionesRsFull = leerTexto("src-tauri/src/db/migraciones.rs");
  const migracionesRs = migracionesRsFull.split("#[cfg(test)]")[0] ?? migracionesRsFull;
  const sqlEnSchemaMigrations = new Set();
  const regexInc = /include_str!\("sql\/([^"]+)"\)/g;
  let inc;
  while ((inc = regexInc.exec(migracionesRs)) !== null) {
    sqlEnSchemaMigrations.add(inc[1]);
  }
  const regexRegVer = /registrar_version_migracion\([^,]+,\s*(\d+)\s*,/g;
  let reg;
  while ((reg = regexRegVer.exec(migracionesRs)) !== null) {
    const prefijo = `${String(reg[1]).padStart(3, "0")}_`;
    for (const a of archivos) {
      if (a.startsWith(prefijo)) sqlEnSchemaMigrations.add(a);
    }
  }
  // `ALTER TABLE` de `migraciones.rs`: evita duplicar columnas ya agregadas por `0XX_*.sql`.
  const regexAlterRs =
    /"(ALTER\s+TABLE\s+(\w+)\s+ADD\s+(?:COLUMN\s+)?([^"]+))"/gi;
  let mRs;
  while ((mRs = regexAlterRs.exec(migracionesRs)) !== null) {
    const nombreTabla = mRs[2];
    const defCol = limpiarComentariosLineaSql(mRs[3].replace(/;\s*$/, ""));
    const tabla = mapaTablas.get(nombreTabla);
    if (!tabla || !defCol) continue;
    const col = parsearColumnaSql(defCol, "migraciones.rs");
    if (!tabla.columnas.some((c) => c.nombre === col.nombre)) {
      tabla.columnas.push(col);
      const fkAlter = parsearReferenciaFk(col.atributos);
      if (fkAlter) {
        clavesForaneas.push({
          tabla: nombreTabla,
          cols: [col.nombre],
          refTabla: fkAlter.refTabla,
          refCols: fkAlter.refCols,
          archivo: "migraciones.rs",
        });
      }
    }
  }

  // Detecta claves foráneas cuyas columnas no coinciden con el prefijo de ningún índice, PK o UNIQUE.
  const prefijosIndexadosPorTabla = new Map();
  const agregarPrefijo = (tabla, cols) => {
    if (cols.length === 0) return;
    if (!prefijosIndexadosPorTabla.has(tabla)) {
      prefijosIndexadosPorTabla.set(tabla, []);
    }
    prefijosIndexadosPorTabla.get(tabla).push(cols.map(normalizarColumnaSql));
  };

  for (const t of tablas) {
    for (const c of t.columnas) {
      if (/\b(?:PRIMARY\s+KEY|UNIQUE)\b/i.test(c.atributos)) {
        agregarPrefijo(t.nombre, [c.nombre]);
      }
    }
    for (const cons of t.constraints) {
      const mPk = cons.match(/^(?:CONSTRAINT\s+\w+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
      if (mPk) agregarPrefijo(t.nombre, mPk[1].split(","));
      const mUniq = cons.match(/^(?:CONSTRAINT\s+\w+\s+)?UNIQUE\s*\(([^)]+)\)/i);
      if (mUniq) agregarPrefijo(t.nombre, mUniq[1].split(","));
    }
  }
  for (const idx of indices) {
    // Los índices parciales (`WHERE ...`) no cubren todas las filas para joins/FK.
    if (!idx.filtroWhere) {
      agregarPrefijo(idx.tabla, idx.cols.split(","));
    }
  }

  const fksSinIndice = clavesForaneas.filter((fk) => {
    const fkNorm = fk.cols.map(normalizarColumnaSql);
    const listas = prefijosIndexadosPorTabla.get(fk.tabla) ?? [];
    return !listas.some(
      (idxCols) =>
        idxCols.length >= fkNorm.length &&
        fkNorm.every((col, pos) => idxCols[pos] === col),
    );
  });

  // Verifica pares conocidos de duplicación SSOT presentes realmente en el DDL actual.
  const tieneColumna = (tabla, col) =>
    Boolean(mapaTablas.get(tabla)?.columnas.some((c) => c.nombre === col));
  const candidatosSsot = [
    {
      campoA: "perfil_comercio.ancho_ticket",
      existeA: tieneColumna("perfil_comercio", "ancho_ticket"),
      campoB: "impresora_config.ancho_mm",
      existeB: tieneColumna("impresora_config", "ancho_mm"),
      nota: "Ancho de papel térmico duplicado entre perfil comercial y configuración de impresora.",
    },
    {
      campoA: "perfil_comercio.abrir_cajon_efectivo",
      existeA: tieneColumna("perfil_comercio", "abrir_cajon_efectivo"),
      campoB: "impresora_config.abrir_cajon_efectivo",
      existeB: tieneColumna("impresora_config", "abrir_cajon_efectivo"),
      nota: "Pulso de cajón duplicado; fuente operativa debe ser `impresora_config`.",
    },
    {
      campoA: "perfil_comercio.copias_ticket",
      existeA: tieneColumna("perfil_comercio", "copias_ticket"),
      campoB: "impresora_config.copias",
      existeB: tieneColumna("impresora_config", "copias"),
      nota: "Cantidad de copias térmicas duplicada entre perfil e impresora.",
    },
    {
      campoA: "arca_config.condicion_iva",
      existeA: tieneColumna("arca_config", "condicion_iva"),
      campoB: "arca_config.condicion_iva_emisor",
      existeB: tieneColumna("arca_config", "condicion_iva_emisor"),
      nota: "Condición frente al IVA del emisor duplicada en la misma tabla (`BED-044`).",
    },
    {
      campoA: "configuracion (clave='redondeo_pesos')",
      existeA: tieneColumna("configuracion", "clave"),
      campoB: "perfil_comercio.redondeo_comercial_centavos",
      existeB: tieneColumna("perfil_comercio", "redondeo_comercial_centavos"),
      nota: "Revisar sincronización entre tabla clave-valor `configuracion` y `perfil_comercio` (`BED-060`).",
    },
    {
      campoA: "configuracion (clave='prefijos_balanza_ean13')",
      existeA: tieneColumna("configuracion", "clave"),
      campoB: "balanza_config.prefijo_peso / prefijo_precio",
      existeB: tieneColumna("balanza_config", "prefijo_peso"),
      nota: "Revisar unificación de prefijos EAN-13 (`BED-060` / `BED-067`).",
    },
  ].filter((item) => item.existeA && item.existeB);

  const totalColumnas = tablas.reduce((acc, t) => acc + t.columnas.length, 0);
  const totalConstraints = tablas.reduce((acc, t) => acc + t.constraints.length, 0);
  const totalIndicesUnicos = indices.filter((i) => i.unico).length;

  let md = `# Esquema de Base de Datos SQLite (WAL)\n\n`;
  md += `> **Archivo generado automáticamente** por \`scripts/generar-docs.mjs\`. No editar a mano.\n\n`;
  md += `- **Tablas totales**: ${tablas.length}\n`;
  md += `- **Columnas totales (incluye \`ALTER TABLE\`)**: ${totalColumnas}\n`;
  md += `- **Constraints de tabla / FTS5**: ${totalConstraints}\n`;
  md += `- **Claves foráneas declaradas**: ${clavesForaneas.length} (**${fksSinIndice.length} sin índice líder**)\n`;
  md += `- **Índices explícitos**: ${indices.length} (${totalIndicesUnicos} \`UNIQUE\`)\n`;
  md += `- **Triggers**: ${triggers.length}\n`;
  md += `- **Migraciones**: ${archivos
    .map((a) =>
      sqlEnSchemaMigrations.size > 0 && !sqlEnSchemaMigrations.has(a)
        ? `\`${a}\` *(idempotente en \`migraciones.rs\`)*`
        : `\`${a}\``,
    )
    .join(", ")}\n\n`;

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
    const colsTexto = idx.filtroWhere
      ? `${escaparCeldaMd(idx.cols)}\` WHERE \`${escaparCeldaMd(idx.filtroWhere)}`
      : escaparCeldaMd(idx.cols);
    md += `| \`${idx.nombre}\` | ${idx.unico ? "UNIQUE" : "INDEX"} | \`${idx.tabla}\` | \`${colsTexto}\` | \`${idx.archivo}\` |\n`;
  }

  md += `\n## Claves foráneas sin índice líder\n\n`;
  if (fksSinIndice.length === 0) {
    md += `Todas las claves foráneas declaradas cuentan con un índice líder (\`PRIMARY KEY\`, \`UNIQUE\` o \`CREATE INDEX\`).\n`;
  } else {
    md += `> Detectadas automáticamente contra el DDL actual (${fksSinIndice.length} de ${clavesForaneas.length} FKs). Evaluar índices en migración de rendimiento (\`BED-025\`).\n\n`;
    md += `| Tabla | Columna(s) FK | Referencia | Migración |\n`;
    md += `| --- | --- | --- | --- |\n`;
    for (const fk of fksSinIndice) {
      md += `| \`${fk.tabla}\` | \`${fk.cols.join(", ")}\` | \`${fk.refTabla}(${fk.refCols.join(", ")})\` | \`${fk.archivo}\` |\n`;
    }
  }

  if (candidatosSsot.length > 0) {
    md += `\n## Duplicaciones de configuración conocidas (estado SSOT)\n\n`;
    md += `| Fuente A | Fuente B | Observación |\n`;
    md += `| --- | --- | --- |\n`;
    for (const item of candidatosSsot) {
      md += `| \`${item.campoA}\` | \`${item.campoB}\` | ${item.nota} |\n`;
    }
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

function extraerPermisosMatchDinamico(cuerpo, nombreVar) {
  const regexMatch = new RegExp(
    `let\\s+${nombreVar}\\s*=\\s*match\\s+([\\w.()\\s]+?)\\s*\\{([\\s\\S]*?)\\};`,
  );
  const m = cuerpo.match(regexMatch);
  if (!m) return null;
  const expresion = m[1].trim().split(".")[0];
  const brazos = [];
  const regexBrazo = /(?:"([^"]+)"|(_))\s*=>\s*"([^"]+)"/g;
  let b;
  while ((b = regexBrazo.exec(m[2])) !== null) {
    const clave = b[1] ?? "otros";
    brazos.push(`\`${b[3]}\` (${clave})`);
  }
  if (brazos.length === 0) return null;
  return `Según \`${expresion}\`: ${brazos.join(" / ")}`;
}

function extraerPermisosOr(cuerpo) {
  const permisosOr = new Set();
  const regexBloque =
    /if\s+[^{]*seguridad_activa[^{]*\{/g;
  let m;
  while ((m = regexBloque.exec(cuerpo)) !== null) {
    const cabecera = m[0];
    if (!/!\s*\w+\.tiene_permiso\s*\(/.test(cabecera)) continue;
    const posLlave = m.index + m[0].length - 1;
    const bloque = extraerCuerpoFuncion(cuerpo, posLlave);
    if (!/PermisoDenegado/.test(bloque)) continue;
    const regexPerm = /!\s*\w+\.tiene_permiso\s*\(\s*"([^"]+)"\s*\)/g;
    let p;
    while ((p = regexPerm.exec(cabecera)) !== null) {
      permisosOr.add(`\`${p[1]}\``);
    }
  }
  return Array.from(permisosOr);
}

function recolectarHelpersAuth(texto) {
  const helpers = new Map();
  const regexFn = /fn\s+(exigir_\w+)\s*\(/g;
  let m;
  while ((m = regexFn.exec(texto)) !== null) {
    const posLlave = texto.indexOf("{", m.index);
    if (posLlave < 0) continue;
    const cuerpo = extraerCuerpoFuncion(texto, posLlave);
    const permisosOr = extraerPermisosOr(cuerpo);
    if (permisosOr.length > 0) {
      helpers.set(m[1], permisosOr.join(" o "));
    }
  }
  return helpers;
}

function detectarAutorizacion(cuerpo, nombre, helpersAuth = new Map()) {
  // Casos explícitos con acceso público parcial verificados contra el cuerpo real.
  if (
    nombre === "listar_medios_pago" &&
    /if\s*!\s*solo_activos\s*\{[\s\S]*?resolver_sesion\s*\(/.test(cuerpo)
  ) {
    return "Público si `solo_activos = true`; sesión activa si `false`";
  }
  if (
    nombre === "obtener_perfil_comercio" &&
    /resolver_sesion\s*\(/.test(cuerpo) &&
    /obtener_perfil_publico\s*\(/.test(cuerpo)
  ) {
    return "Público (perfil mínimo); completo con sesión activa";
  }
  if (
    nombre === "obtener_estado_sistema" &&
    /resolver_sesion\s*\(/.test(cuerpo) &&
    /tiene_permiso\s*\(\s*"config\.manage"\s*\)/.test(cuerpo)
  ) {
    return "Público (mínimo); conteos con sesión; `ruta_bd` con `config.manage`";
  }

  // Permisos fijos con exigir_permiso(..., "permiso").
  const permisos = new Set();
  const regexPermiso = /exigir_permiso\([^,]+,[^,]+,\s*"([^"]+)"\s*\)/g;
  let m;
  while ((m = regexPermiso.exec(cuerpo)) !== null) {
    permisos.add(`\`${m[1]}\``);
  }
  if (permisos.size > 0) {
    return Array.from(permisos).join(", ");
  }

  // Permiso dinámico resuelto por `let var = match ... { ... }; exigir_permiso(..., var)`.
  const matchVar = cuerpo.match(/exigir_permiso\([^,]+,[^,]+,\s*([a-zA-Z_]\w*)\s*\)/);
  if (matchVar) {
    const descDinamica = extraerPermisosMatchDinamico(cuerpo, matchVar[1]);
    if (descDinamica) return descDinamica;
  }

  // Autorización combinada con OR (`if actor.seguridad_activa && !actor.tiene_permiso("a") && !actor.tiene_permiso("b")`).
  const permisosOr = extraerPermisosOr(cuerpo);
  if (permisosOr.length > 0) {
    return permisosOr.join(" o ");
  }

  // Helpers locales de autorización `fn exigir_...` definidos en el mismo archivo de comandos.
  for (const [helperNombre, helperAuth] of helpersAuth.entries()) {
    if (new RegExp(`\\b${helperNombre}\\s*\\(`).test(cuerpo)) {
      return helperAuth;
    }
  }

  if (/autorizar_supervisor\s*\(/.test(cuerpo)) return "PIN de supervisor";
  if (/resolver_sesion\s*\(/.test(cuerpo)) return "Sesión activa";
  if (/iniciar_sesion(?:_sin_lock)?\s*\(/.test(cuerpo)) return "Público (login + rate-limit)";
  if (/cerrar_sesion\s*\(/.test(cuerpo)) return "Token de sesión";
  if (nombre === "obtener_preset_rubro") {
    return "Público (lectura estática de preset)";
  }
  if (nombre === "verificar_actualizacion") {
    return "Público (consulta de versión)";
  }
  if (nombre === "listar_catalogo_permisos" || nombre === "listar_usuarios_login") {
    return "Público (pantalla de login)";
  }
  if (nombre === "listar_denominaciones_efectivo") {
    return "Sin auth (catálogo operativo)";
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
    const helpersAuth = recolectarHelpersAuth(texto);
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
      const auth = detectarAutorizacion(cuerpo, nombre, helpersAuth);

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
