/**
 * Gate estático del contrato IPC entre Rust (`#[tauri::command]`), `fixtures/contratos.json`
 * y el cliente TS/TSX (`src/`).
 *
 * `tauri-macros 2.8.1` aplica `ArgumentCase::Camel` (`to_lower_camel_case()`) a los
 * parámetros top-level de cada comando, mientras que los objetos anidados los
 * deserializa serde por nombre de campo `snake_case`. Este script verifica:
 * 1. Cada `invocarSeguro("comando", { ... })` e `invoke("comando", { ... })` en `src/`
 *    (`.ts` y `.tsx`, excluyendo tests y `test-utils/`) envía claves top-level camelCase válidas.
 * 2. Cada literal de evento `escaner-movil://*` y `actualizacion://*` en `src/` existe
 *    en `fixtures/contratos.json`.
 * 3. Paridad 1:1 de `ALERTA_IDS_VALIDAS`, `ALERTA_IDS_SOLO_UI` y `MODOS_CONTEO_MOVIL`
 *    entre TypeScript y `fixtures/contratos.json`.
 * 4. Integridad y paridad contractual de `condiciones_iva`, `limites_paginacion`,
 *    `topes_normativos`, `estados_*`, `eventos_actualizador`, `presets_rubro` y
 *    `color_categoria_default` en `fixtures/contratos.json`, `src/lib/constantes.ts`
 *    y `src-tauri/src/core/contratos.rs`.
 *
 * Uso:
 *   node scripts/verificar-ipc.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(__dirname, "..");
const DIR_RUST = path.join(RAIZ, "src-tauri", "src");
const DIR_SRC = path.join(RAIZ, "src");
const RUTA_CONTRATOS = path.join(RAIZ, "fixtures", "contratos.json");
const RUTA_CONSTANTES_TS = path.join(RAIZ, "src", "lib", "constantes.ts");
const RUTA_CONTRATOS_RS = path.join(RAIZ, "src-tauri", "src", "core", "contratos.rs");

const REGEX_COMANDO_RUST =
  /#\[tauri::command[^\]]*\]\s*(?:#[^\]]*\]\s*)*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*\(([\s\S]*?)\)\s*(?:->|{)/g;
const REGEX_LLAMADA_TS =
  /\b(?:invocarSeguro|invoke)(?:<[\s\S]*?>)?\(\s*"([^"]+)"\s*,\s*\{/g;
const REGEX_EVENTO_ESCANER = /["'`](escaner-movil:\/\/[a-z0-9-]+)["'`]/g;
const REGEX_EVENTO_ACTUALIZADOR = /["'`](actualizacion:\/\/[a-z0-9-]+)["'`]/g;
const REGEX_IDENTIFICADOR = /^[A-Za-z_$][\w$]*$/;

function listarArchivos(dir, extensiones) {
  const resultado = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.isDirectory()) {
      if (entrada.name === "test-utils") continue;
      resultado.push(...listarArchivos(path.join(dir, entrada.name), extensiones));
    } else if (
      extensiones.some((ext) => entrada.name.endsWith(ext)) &&
      !/\.test\.[tj]sx?$/.test(entrada.name) &&
      entrada.name !== "test-setup.ts"
    ) {
      resultado.push(path.join(dir, entrada.name));
    }
  }
  return resultado;
}

function rutaRelativa(ruta) {
  return path.relative(RAIZ, ruta).split(path.sep).join("/");
}

function numeroLinea(texto, indice) {
  return texto.slice(0, indice).split("\n").length;
}

/** Reemplaza comentarios de línea y de bloque por espacios conservando saltos de línea y cadenas. */
function quitarComentariosConservandoLineas(texto) {
  let out = "";
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    const sig = texto[i + 1];
    if (c === '"' || c === "'" || c === "`") {
      const comilla = c;
      out += c;
      i += 1;
      while (i < texto.length) {
        const ch = texto[i];
        out += ch;
        i += 1;
        if (ch === "\\" && i < texto.length) {
          out += texto[i];
          i += 1;
          continue;
        }
        if (ch === comilla) break;
      }
      continue;
    }
    if (c === "/" && sig === "/") {
      out += "  ";
      i += 2;
      while (i < texto.length && texto[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (c === "/" && sig === "*") {
      out += "  ";
      i += 2;
      while (i < texto.length && !(texto[i] === "*" && texto[i + 1] === "/")) {
        out += texto[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < texto.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** Convierte `snake_case` a `lowerCamelCase`, igual que `tauri-macros` (`heck`). */
function aLowerCamelCase(nombre) {
  return nombre.replace(/_([A-Za-z0-9])/g, (_, letra) => letra.toUpperCase());
}

/** Divide parámetros por comas de nivel superior respetando `<...>`, `[...]` y `(...)`. */
function dividirParametros(texto) {
  const partes = [];
  let angulo = 0;
  let corchete = 0;
  let parentesis = 0;
  let inicio = 0;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    if (c === "<") angulo += 1;
    else if (c === ">") angulo = Math.max(0, angulo - 1);
    else if (c === "[") corchete += 1;
    else if (c === "]") corchete = Math.max(0, corchete - 1);
    else if (c === "(") parentesis += 1;
    else if (c === ")") parentesis = Math.max(0, parentesis - 1);
    else if (c === "," && angulo === 0 && corchete === 0 && parentesis === 0) {
      partes.push(texto.slice(inicio, i).trim());
      inicio = i + 1;
    }
  }
  partes.push(texto.slice(inicio).trim());
  return partes.filter(Boolean);
}

/** Extrae las claves top-level de un objeto TS, ignorando cadenas y comentarios. */
function extraerClavesTopLevel(cuerpo) {
  const partes = [];
  let llave = 0;
  let corchete = 0;
  let angulo = 0;
  let parentesis = 0;
  let inicio = 0;
  let i = 0;
  while (i < cuerpo.length) {
    const c = cuerpo[i];
    if (c === '"' || c === "'" || c === "`") {
      const comilla = c;
      i += 1;
      while (i < cuerpo.length) {
        if (cuerpo[i] === "\\") {
          i += 2;
          continue;
        }
        if (cuerpo[i] === comilla) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === "{") llave += 1;
    else if (c === "}") llave = Math.max(0, llave - 1);
    else if (c === "[") corchete += 1;
    else if (c === "]") corchete = Math.max(0, corchete - 1);
    else if (c === "<") angulo += 1;
    else if (c === ">") angulo = Math.max(0, angulo - 1);
    else if (c === "(") parentesis += 1;
    else if (c === ")") parentesis = Math.max(0, parentesis - 1);
    else if (c === "," && llave === 0 && corchete === 0 && angulo === 0 && parentesis === 0) {
      partes.push(cuerpo.slice(inicio, i).trim());
      inicio = i + 1;
    }
    i += 1;
  }
  partes.push(cuerpo.slice(inicio).trim());

  const claves = [];
  let tieneSpread = false;
  for (const parte of partes) {
    if (!parte) continue;
    if (parte.startsWith("...")) {
      tieneSpread = true;
      continue;
    }
    const dosPuntos = parte.indexOf(":");
    if (dosPuntos === -1) {
      if (REGEX_IDENTIFICADOR.test(parte)) claves.push(parte);
      continue;
    }
    const nombre = parte.slice(0, dosPuntos).trim();
    if (REGEX_IDENTIFICADOR.test(nombre)) claves.push(nombre);
  }
  return { claves, tieneSpread };
}

/** Encuentra el `}` que cierra el objeto abierto en `indiceApertura`. */
function encontrarCierreObjeto(texto, indiceApertura) {
  let profundidad = 0;
  let i = indiceApertura;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"' || c === "'" || c === "`") {
      const comilla = c;
      i += 1;
      while (i < texto.length) {
        if (texto[i] === "\\") {
          i += 2;
          continue;
        }
        if (texto[i] === comilla) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === "{") profundidad += 1;
    else if (c === "}") {
      profundidad -= 1;
      if (profundidad === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function cargarComandosRust() {
  const comandos = new Map();
  for (const archivo of listarArchivos(DIR_RUST, [".rs"])) {
    const texto = fs.readFileSync(archivo, "utf8");
    REGEX_COMANDO_RUST.lastIndex = 0;
    let coincidencia;
    while ((coincidencia = REGEX_COMANDO_RUST.exec(texto)) !== null) {
      const nombre = coincidencia[1];
      const requeridas = new Set();
      const opcionales = new Set();
      for (const param of dividirParametros(coincidencia[2])) {
        const partes = param.match(/^(\w+)\s*:\s*([\s\S]+)$/);
        if (!partes) continue;
        const [, nombreParam, tipo] = partes;
        if (tipo.startsWith("State<") || tipo === "AppHandle") continue;
        const clave = aLowerCamelCase(nombreParam);
        if (tipo.startsWith("Option<")) opcionales.add(clave);
        else requeridas.add(clave);
      }
      if (comandos.has(nombre)) {
        const existente = comandos.get(nombre);
        for (const clave of requeridas) existente.requeridas.add(clave);
        for (const clave of opcionales) existente.opcionales.add(clave);
      } else {
        comandos.set(nombre, { requeridas, opcionales });
      }
    }
  }
  return comandos;
}

function extraerArrayConstTs(rutaRel, nombreConst) {
  const abs = path.join(RAIZ, rutaRel);
  const texto = quitarComentariosConservandoLineas(fs.readFileSync(abs, "utf8"));
  const regex = new RegExp(`export\\s+const\\s+${nombreConst}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as\\s+const`);
  const m = texto.match(regex);
  if (!m) return null;
  const valores = [];
  const regexLit = /["']([^"']+)["']/g;
  let lit;
  while ((lit = regexLit.exec(m[1])) !== null) {
    valores.push(lit[1]);
  }
  return valores;
}

function verificarConstanteContrato(errores, rutaRel, nombreConst, esperado, etiquetaJson) {
  const abs = path.join(RAIZ, rutaRel);
  const texto = quitarComentariosConservandoLineas(fs.readFileSync(abs, "utf8"));
  const reexportaDesdeConstantes =
    new RegExp(`import\\s*\\{[^}]*\\b${nombreConst}\\b[^}]*\\}\\s*from\\s*["']\\./constantes["']`).test(texto) &&
    new RegExp(`export\\s*\\{[^}]*\\b${nombreConst}\\b[^}]*\\}`).test(texto);
  const reexportDirecto = new RegExp(
    `export\\s*\\{[^}]*\\b${nombreConst}\\b[^}]*\\}\\s*from\\s*["']\\./constantes["']`,
  ).test(texto);
  if (reexportaDesdeConstantes || reexportDirecto) {
    if (!fs.existsSync(RUTA_CONSTANTES_TS)) {
      errores.push(`${rutaRel}: reexporta '${nombreConst}' desde './constantes', pero falta src/lib/constantes.ts.`);
      return;
    }
    const tsConst = quitarComentariosConservandoLineas(fs.readFileSync(RUTA_CONSTANTES_TS, "utf8"));
    const binding = new RegExp(`export\\s+const\\s+${nombreConst}\\b[\\s\\S]{0,120}=\\s*contratos\\.${etiquetaJson}\\b`);
    if (!binding.test(tsConst)) {
      errores.push(
        `src/lib/constantes.ts: '${nombreConst}' debe derivarse directamente de 'contratos.${etiquetaJson}'.`,
      );
    }
    return;
  }

  const actual = extraerArrayConstTs(rutaRel, nombreConst);
  if (!actual) {
    errores.push(
      `${rutaRel}: no se encontró 'export const ${nombreConst} = [...] as const' ni reexportación desde './constantes'.`,
    );
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(esperado)) {
    errores.push(
      `${rutaRel}: '${nombreConst}' (${JSON.stringify(actual)}) no coincide con fixtures/contratos.json.${etiquetaJson} (${JSON.stringify(esperado)}).`,
    );
  }
}

function esArrayStringsUnicos(valor) {
  return (
    Array.isArray(valor) &&
    valor.length > 0 &&
    valor.every((item) => typeof item === "string" && item.trim().length > 0) &&
    new Set(valor).size === valor.length
  );
}

function verificarContratosCompletos(errores, contratos) {
  const claveRubrosEsperados = [
    "general",
    "kiosco",
    "almacen_fiambreria",
    "indumentaria",
    "ferreteria",
    "dietetica_farmacia",
    "electronica",
  ];
  const flagsRubro = [
    "mod_variantes",
    "mod_balanzas_ean13",
    "mod_lotes_vencimientos",
    "mod_series_garantia",
    "mod_listas_precios",
    "mod_combos_promos",
    "mod_cuentas_corrientes",
    "mod_arca_fiscal",
  ];

  // 1. condiciones_iva
  if (!Array.isArray(contratos.condiciones_iva) || contratos.condiciones_iva.length === 0) {
    errores.push("fixtures/contratos.json: falta array no vacío 'condiciones_iva'.");
  } else {
    const codigos = new Set();
    const idsArca = new Set();
    for (const entry of contratos.condiciones_iva) {
      if (
        !entry ||
        typeof entry.codigo !== "string" ||
        !Number.isInteger(entry.id_arca) ||
        typeof entry.etiqueta !== "string" ||
        typeof entry.etiqueta_corta !== "string"
      ) {
        errores.push(`fixtures/contratos.json: entrada inválida en 'condiciones_iva': ${JSON.stringify(entry)}.`);
        continue;
      }
      if (codigos.has(entry.codigo) || idsArca.has(entry.id_arca)) {
        errores.push(`fixtures/contratos.json: código o id_arca duplicado en 'condiciones_iva': ${entry.codigo}.`);
      }
      codigos.add(entry.codigo);
      idsArca.add(entry.id_arca);
    }
    for (const req of ["monotributo", "responsable_inscripto", "exento", "consumidor_final"]) {
      if (!codigos.has(req)) {
        errores.push(`fixtures/contratos.json: falta condición IVA obligatoria '${req}'.`);
      }
    }
  }

  // 2. limites_paginacion
  const lim = contratos.limites_paginacion;
  if (!lim || typeof lim !== "object" || Array.isArray(lim)) {
    errores.push("fixtures/contratos.json: falta objeto 'limites_paginacion'.");
  } else {
    for (const [k, v] of Object.entries(lim)) {
      if (k === "clientes" && v === null) continue;
      if (!Number.isInteger(v) || v <= 0) {
        errores.push(`fixtures/contratos.json: 'limites_paginacion.${k}' debe ser entero positivo (o null para clientes).`);
      }
    }
    if (lim.etiquetas !== lim.catalogo) {
      errores.push("fixtures/contratos.json: 'limites_paginacion.etiquetas' debe coincidir con 'catalogo'.");
    }
  }

  // 3. topes_normativos
  const topes = contratos.topes_normativos;
  if (!topes || typeof topes !== "object" || Array.isArray(topes)) {
    errores.push("fixtures/contratos.json: falta objeto 'topes_normativos'.");
  } else {
    if (topes.rg5700_consumidor_final_centavos !== 1_000_000_000) {
      errores.push("fixtures/contratos.json: 'rg5700_consumidor_final_centavos' debe ser 1000000000.");
    }
    if (!Array.isArray(topes.redondeo_opciones_centavos) || topes.redondeo_opciones_centavos.length === 0) {
      errores.push("fixtures/contratos.json: falta 'redondeo_opciones_centavos' no vacío.");
    }
    if (!esArrayStringsUnicos(topes.prefijos_cuit)) {
      errores.push("fixtures/contratos.json: 'prefijos_cuit' debe ser array de strings únicos no vacío.");
    }
    if (!Number.isInteger(topes.max_pesos_enteros) || topes.max_pesos_enteros <= 0) {
      errores.push("fixtures/contratos.json: 'max_pesos_enteros' inválido.");
    }
    if (!Number.isInteger(topes.max_cantidad_entera) || topes.max_cantidad_entera <= 0) {
      errores.push("fixtures/contratos.json: 'max_cantidad_entera' inválido.");
    }
    const umb = topes.umbrales_cert_arca_dias;
    if (!umb || !Number.isInteger(umb.critico) || !Number.isInteger(umb.aviso) || umb.critico <= 0 || umb.critico >= umb.aviso) {
      errores.push("fixtures/contratos.json: 'umbrales_cert_arca_dias' inválido (requiere 0 < critico < aviso).");
    }
  }

  // 4. estados_* y eventos_actualizador
  for (const clave of [
    "estados_cobro_digital",
    "estados_arca",
    "estados_serie",
    "estados_presupuesto",
    "estados_conteo_movil",
    "eventos_actualizador",
  ]) {
    if (!esArrayStringsUnicos(contratos[clave])) {
      errores.push(`fixtures/contratos.json: '${clave}' debe ser un array no vacío de strings únicos.`);
    }
  }

  // 5. presets_rubro y color_categoria_default
  if (typeof contratos.color_categoria_default !== "string" || !contratos.color_categoria_default.startsWith("var(--cat-")) {
    errores.push("fixtures/contratos.json: 'color_categoria_default' debe referenciar un token 'var(--cat-...)'.");
  }
  const presets = contratos.presets_rubro;
  if (!presets || typeof presets !== "object" || Array.isArray(presets)) {
    errores.push("fixtures/contratos.json: falta objeto 'presets_rubro'.");
  } else {
    for (const rubro of claveRubrosEsperados) {
      const p = presets[rubro];
      if (!p || typeof p !== "object" || p.rubro_activo !== rubro) {
        errores.push(`fixtures/contratos.json: falta preset válido para rubro '${rubro}'.`);
        continue;
      }
      for (const flag of flagsRubro) {
        if (typeof p[flag] !== "boolean") {
          errores.push(`fixtures/contratos.json: 'presets_rubro.${rubro}.${flag}' debe ser booleano.`);
        }
      }
    }
  }

  // 6. Consumo SSOT en src-tauri/src/core/contratos.rs
  if (!fs.existsSync(RUTA_CONTRATOS_RS)) {
    errores.push("Falta src-tauri/src/core/contratos.rs para validar paridad Rust ↔ fixtures/contratos.json.");
  } else {
    const rs = quitarComentariosConservandoLineas(fs.readFileSync(RUTA_CONTRATOS_RS, "utf8"));
    if (!rs.includes("fixtures/contratos.json") || !rs.includes("include_str!")) {
      errores.push("src-tauri/src/core/contratos.rs: debe embeber fixtures/contratos.json con include_str!.");
    }
    for (const campo of [
      "condiciones_iva",
      "limites_paginacion",
      "topes_normativos",
      "estados_cobro_digital",
      "estados_arca",
      "estados_serie",
      "estados_presupuesto",
      "estados_conteo_movil",
      "eventos_actualizador",
      "presets_rubro",
      "color_categoria_default",
    ]) {
      if (!rs.includes(campo)) {
        errores.push(`src-tauri/src/core/contratos.rs: falta referencia contractual a '${campo}'.`);
      }
    }
  }

  // 7. Consumo SSOT y exports en src/lib/constantes.ts
  if (!fs.existsSync(RUTA_CONSTANTES_TS)) {
    errores.push("Falta src/lib/constantes.ts para exponer el SSOT de fixtures/contratos.json.");
  } else {
    const ts = quitarComentariosConservandoLineas(fs.readFileSync(RUTA_CONSTANTES_TS, "utf8"));
    if (!/from\s+["'][^"']*fixtures\/contratos\.json["']/.test(ts)) {
      errores.push("src/lib/constantes.ts: debe importar directamente fixtures/contratos.json.");
    }
    for (const simbolo of [
      "CONDICIONES_IVA",
      "LIMITES_PAGINACION",
      "TOPES_NORMATIVOS",
      "ESTADOS_COBRO_DIGITAL",
      "ESTADOS_ARCA",
      "ESTADOS_SERIE",
      "ESTADOS_PRESUPUESTO",
      "ESTADOS_CONTEO_MOVIL",
      "EVENTOS_ACTUALIZADOR",
      "PRESETS_RUBRO",
      "COLOR_CATEGORIA_DEFAULT",
    ]) {
      if (!new RegExp(`export\\s+(?:const|function)\\s+${simbolo}\\b`).test(ts)) {
        errores.push(`src/lib/constantes.ts: falta export '${simbolo}'.`);
      }
    }
  }
}

function verificarLlamadasYEventos(comandosRust, contratos) {
  const errores = [];
  const eventosValidos = new Set(contratos.eventos_escaner_movil);
  const eventosActualizadorValidos = new Set(contratos.eventos_actualizador);
  const archivos = listarArchivos(DIR_SRC, [".ts", ".tsx"]);
  let totalLlamadas = 0;
  let totalEventos = 0;

  for (const archivo of archivos) {
    const crudo = fs.readFileSync(archivo, "utf8").replaceAll("\r\n", "\n");
    const texto = quitarComentariosConservandoLineas(crudo);
    const relativa = rutaRelativa(archivo);

    REGEX_LLAMADA_TS.lastIndex = 0;
    let coincidencia;
    while ((coincidencia = REGEX_LLAMADA_TS.exec(texto)) !== null) {
      totalLlamadas += 1;
      const comando = coincidencia[1];
      const linea = numeroLinea(texto, coincidencia.index);
      const apertura = coincidencia.index + coincidencia[0].length - 1;
      const cierre = encontrarCierreObjeto(texto, apertura);
      if (cierre === -1) {
        errores.push(`${relativa}:${linea}: no se encontró el cierre del objeto para '${comando}'.`);
        continue;
      }
      const { claves, tieneSpread } = extraerClavesTopLevel(texto.slice(apertura + 1, cierre));
      const contrato = comandosRust.get(comando);
      if (!contrato) {
        errores.push(`${relativa}:${linea}: el comando '${comando}' no existe en Rust.`);
        continue;
      }
      const esperadas = new Set([...contrato.requeridas, ...contrato.opcionales]);
      const faltantes = [...contrato.requeridas].filter((clave) => !claves.includes(clave));
      const sobrantes = claves.filter((clave) => !esperadas.has(clave));
      if (!tieneSpread && faltantes.length > 0) {
        errores.push(
          `${relativa}:${linea}: '${comando}' falta la clave obligatoria en camelCase: ${faltantes.join(", ")}.`,
        );
      }
      if (sobrantes.length > 0) {
        errores.push(
          `${relativa}:${linea}: '${comando}' envía claves desconocidas: ${sobrantes.join(", ")}.`,
        );
      }
    }

    REGEX_EVENTO_ESCANER.lastIndex = 0;
    let ev;
    while ((ev = REGEX_EVENTO_ESCANER.exec(texto)) !== null) {
      totalEventos += 1;
      const evento = ev[1];
      if (!eventosValidos.has(evento)) {
        const linea = numeroLinea(texto, ev.index);
        errores.push(
          `${relativa}:${linea}: evento '${evento}' no está declarado en fixtures/contratos.json.eventos_escaner_movil.`,
        );
      }
    }

    REGEX_EVENTO_ACTUALIZADOR.lastIndex = 0;
    let evUpd;
    while ((evUpd = REGEX_EVENTO_ACTUALIZADOR.exec(texto)) !== null) {
      totalEventos += 1;
      const evento = evUpd[1];
      if (!eventosActualizadorValidos.has(evento)) {
        const linea = numeroLinea(texto, evUpd.index);
        errores.push(
          `${relativa}:${linea}: evento '${evento}' no está declarado en fixtures/contratos.json.eventos_actualizador.`,
        );
      }
    }
  }

  verificarConstanteContrato(
    errores,
    "src/lib/soporte.ts",
    "ALERTA_IDS_VALIDAS",
    contratos.alerta_ids_validas,
    "alerta_ids_validas",
  );
  verificarConstanteContrato(
    errores,
    "src/lib/soporte.ts",
    "ALERTA_IDS_SOLO_UI",
    contratos.alerta_ids_solo_ui,
    "alerta_ids_solo_ui",
  );
  verificarConstanteContrato(
    errores,
    "src/lib/escaner_movil.ts",
    "MODOS_CONTEO_MOVIL",
    contratos.modos_conteo_movil,
    "modos_conteo_movil",
  );
  verificarContratosCompletos(errores, contratos);

  return { errores, totalLlamadas, totalEventos, totalArchivos: archivos.length };
}

const contratos = JSON.parse(fs.readFileSync(RUTA_CONTRATOS, "utf8"));
const comandosRust = cargarComandosRust();
const { errores, totalLlamadas, totalEventos, totalArchivos } = verificarLlamadasYEventos(
  comandosRust,
  contratos,
);

if (errores.length > 0) {
  process.stderr.write(`[ERROR] Contrato IPC incumplido (${errores.length} problema/s):\n`);
  for (const error of errores) process.stderr.write(`  - ${error}\n`);
  process.stderr.write(
    "Los argumentos top-level de #[tauri::command] deben estar en camelCase (tauri-macros 2.8.1).\n",
  );
  process.exit(1);
}

process.stdout.write(
  `[OK] Contrato IPC verificado (${comandosRust.size} comandos, ${totalLlamadas} llamadas en ${totalArchivos} archivos TS/TSX, ${totalEventos} eventos escáner, paridad con fixtures/contratos.json).\n`,
);
