/**
 * Gate estático de diseño, seguridad UI, aritmética exacta y copy humano (`es-AR`) para Mostrador.
 *
 * Verifica en `src/` (excluyendo `*.test.*`, `test-setup.ts` y `src/test-utils/`):
 * 1. Cero colores literales (`#RGB`/`#RGBA`/`#RRGGBB`/`#RRGGBBAA`, `rgb()`, `rgba()`,
 *    `hsl()`, `hsla()`, `oklch()`, `oklab()`, `hwb()`, `lab()`, `lch()`, y colores nombrados
 *    CSS/SVG como `white`, `black`, `red`, `blue`, `gray`, `grey`, etc.) fuera de
 *    `src/estilos/tokens.css`, incluyendo estilos en línea.
 * 2. Cero usos del typo histórico `.tabla-wrap`.
 * 3. Cero `style={{...}}` fuera de la allowlist dinámica documentada.
 * 4. Cero usos (incluso multilínea, ignorando comentarios) de `dangerouslySetInnerHTML`,
 *    `eval(`, `new Function(`, `.innerHTML`/`.outerHTML`, `document.write(`,
 *    popups nativos (`alert`/`confirm`/`prompt`), `console.log`/`debug`/`info`,
 *    `window.open(` sin `noopener` ni `target="_blank"` sin `rel="noopener noreferrer"`.
 * 5. Cero imports de `sonner` fuera de `src/componentes/ui/AvisosToast.tsx` y `src/lib/avisos.ts`.
 * 6. Cero `parseFloat(` ni `.toFixed(` en `src/componentes/` y `src/lib/`.
 * 7. Cero términos técnicos prohibidos en copy visible de UI estándar y strings de usuario
 *    en `src/lib/` (salvo bloques marcados explícitamente como diagnóstico técnico).
 *
 * Uso:
 *   node scripts/verificar-ui.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(__dirname, "..");
const DIR_SRC = path.join(RAIZ, "src");

const ARCHIVOS_PERMITIDOS_HEX = new Set(["src/estilos/tokens.css"]);
const ARCHIVOS_PERMITIDOS_SONNER = new Set([
  "src/componentes/ui/AvisosToast.tsx",
  "src/lib/avisos.ts",
]);
const ARCHIVOS_PERMITIDOS_STYLE_INLINE = new Set([
  "src/componentes/ui/AvisosToast.tsx",
  "src/componentes/ui/MenuUsuario.tsx",
  "src/componentes/ui/PopoverAlertas.tsx",
  "src/componentes/ui/TablaDatos.tsx",
  "src/componentes/catalogo/TabProductos.tsx",
  "src/componentes/pos/PosCatalogo.tsx",
]);

const EXTENSIONES_REVISADAS = new Set([".ts", ".tsx", ".css"]);

const REGEX_HEX = /(?<![\w/&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g;
const REGEX_COLOR_FN = /\b(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch)\s*\(/gi;
const COLORES_NOMBRADOS = [
  "aliceblue",
  "antiquewhite",
  "aqua",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "black",
  "blanchedalmond",
  "blue",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "cyan",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "fuchsia",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "gray",
  "green",
  "greenyellow",
  "grey",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "lime",
  "limegreen",
  "linen",
  "magenta",
  "maroon",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "navy",
  "oldlace",
  "olive",
  "olivedrab",
  "orange",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "purple",
  "rebeccapurple",
  "red",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "silver",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "teal",
  "thistle",
  "tomato",
  "turquoise",
  "violet",
  "wheat",
  "white",
  "whitesmoke",
  "yellow",
  "yellowgreen",
];
const REGEX_COLOR_NOMBRADO = new RegExp(`(?<![\\w#-])(?:${COLORES_NOMBRADOS.join("|")})(?![\\w-])`, "gi");
const REGEX_DECL_COLOR_CSS =
  /(?<![\w-])(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|text-decoration-color|column-rule-color|stop-color|flood-color|lighting-color|scrollbar-color)\s*:\s*([^;{}]+)/gi;
const REGEX_ATTR_COLOR_SVG =
  /(?<![\w-])(?:fill|stroke|stopColor|stop-color|floodColor|flood-color|color|bgColor|bgcolor)\s*=\s*(?:\\?["']([^"'\\]*)\\?["']|\{\s*["'`]([^"'`]*)["'`]\s*\})/gi;
const REGEX_PROP_COLOR_OBJ =
  /(?:^|[,{\s])(?:color|background|backgroundColor|border|borderColor|borderTop|borderRight|borderBottom|borderLeft|borderTopColor|borderRightColor|borderBottomColor|borderLeftColor|outline|outlineColor|fill|stroke|stopColor|caretColor|accentColor|textDecorationColor|boxShadow|textShadow)\s*:\s*["'`]([^"'`]*)["'`]/gi;
const REGEX_STYLE_INLINE_OBJ = /\bstyle\s*=\s*\{\{/g;
const REGEX_POPUP_NATIVO =
  /(?:^|[^\w.$])(?:(?:window|globalThis|self)\.)?(?:alert|confirm|prompt)\s*\(/g;
const REGEX_CONSOLE_LOG = /\bconsole\.(?:log|debug|info)\s*\(/g;
const REGEX_IMPORT_SONNER = /\bimport\b[\s\S]*?\bfrom\s*["']sonner["']/g;
const REGEX_EVAL_O_DOM_INSEGURO =
  /\beval\s*\(|\bnew\s+Function\s*\(|\.(?:innerHTML|outerHTML)\s*=|\bdocument\.write\s*\(/g;
const REGEX_FLOTANTES_DINERO = /\bparseFloat\s*\(|\.toFixed\s*\(/g;
const REGEX_WINDOW_OPEN = /\b(?:window\.|globalThis\.)?open\s*\(/g;

const PALABRAS_TECNICAS_PROHIBIDAS = [
  { etiqueta: "SQLite", regex: /(?<![.\w])SQLite(?![.\w])/i },
  { etiqueta: "WAL", regex: /\bWAL\b/ },
  { etiqueta: "IPC", regex: /\bIPC\b/ },
  { etiqueta: "Fase 0..10", regex: /\bFase\s+(?:10|[0-9])\b/i },
  { etiqueta: "outbox", regex: /\boutbox\b/i },
  { etiqueta: "WSFEv1", regex: /\bWSFEv1\b/i },
  { etiqueta: "PC858", regex: /\bPC858\b/i },
  { etiqueta: "EMVCo", regex: /\bEMVCo\b/i },
  { etiqueta: "N-mixtos", regex: /\bN-mixtos?\b/i },
  { etiqueta: "Fundación", regex: /\bFundaci[oó]n\b/i },
];

function listarArchivos(dir) {
  const resultado = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "test-utils") continue;
      resultado.push(...listarArchivos(abs));
      continue;
    }
    if (!EXTENSIONES_REVISADAS.has(path.extname(entrada.name))) continue;
    if (/\.test\.[tj]sx?$/.test(entrada.name) || entrada.name === "test-setup.ts") continue;
    resultado.push(abs);
  }
  return resultado;
}

/**
 * Reemplaza comentarios `//` y `/* ... *\/` (y `{/* ... *\/}`) por espacios conservando
 * saltos de línea para mantener exactitud de líneas y respetar cadenas (`https://...`).
 */
function quitarComentariosConservandoLineas(contenido, esCss) {
  let out = "";
  let i = 0;
  while (i < contenido.length) {
    const c = contenido[i];
    const sig = contenido[i + 1];

    if (c === '"' || c === "'" || (!esCss && c === "`")) {
      const comilla = c;
      out += c;
      i += 1;
      while (i < contenido.length) {
        const ch = contenido[i];
        out += ch;
        i += 1;
        if (ch === "\\" && i < contenido.length) {
          out += contenido[i];
          i += 1;
          continue;
        }
        if (ch === comilla) break;
      }
      continue;
    }

    if (!esCss && c === "/" && sig === "/") {
      out += "  ";
      i += 2;
      while (i < contenido.length && contenido[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (c === "/" && sig === "*") {
      out += "  ";
      i += 2;
      while (i < contenido.length && !(contenido[i] === "*" && contenido[i + 1] === "/")) {
        out += contenido[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < contenido.length) {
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

/** Reemplaza contenido de literales cadena por vacío, conservando saltos de línea. */
function quitarLiteralesCadena(texto) {
  let out = "";
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"' || c === "'" || c === "`") {
      const comilla = c;
      out += `${comilla}`;
      i += 1;
      while (i < texto.length) {
        const ch = texto[i];
        if (ch === "\\" && i < texto.length - 1) {
          out += texto[i + 1] === "\n" ? "\n" : " ";
          i += 2;
          continue;
        }
        if (ch === comilla) {
          out += comilla;
          i += 1;
          break;
        }
        out += ch === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function esLineaInternaNoCopy(linea) {
  const t = linea.trim();
  return (
    t.startsWith("import ") ||
    t.startsWith("export type ") ||
    t.startsWith("export interface ") ||
    t.startsWith("interface ") ||
    t.startsWith("type ") ||
    t.startsWith("console.") ||
    /^\}?\s*from\s+["']/.test(t)
  );
}

function calcularLinea(texto, indice) {
  let linea = 1;
  for (let i = 0; i < indice; i += 1) {
    if (texto.charCodeAt(i) === 10) linea += 1;
  }
  return linea;
}

function primeraLineaSnippet(texto, indice) {
  const inicio = texto.lastIndexOf("\n", indice) + 1;
  const fin = texto.indexOf("\n", indice);
  return texto.slice(inicio, fin === -1 ? texto.length : fin).trim();
}

function limpiarRefsNoColor(valor) {
  let actual = valor.replace(/url\s*\([^)]*\)/gi, " ");
  let previo = "";
  while (actual !== previo) {
    previo = actual;
    actual = actual.replace(/var\s*\([^()]*\)/gi, " ");
  }
  return actual;
}

function revisarColoresNombrados(sinComentarios, esCss, rel, hallazgos) {
  const regexes = esCss
    ? [REGEX_DECL_COLOR_CSS]
    : [REGEX_ATTR_COLOR_SVG, REGEX_PROP_COLOR_OBJ];

  for (const regex of regexes) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(sinComentarios)) !== null) {
      const valorCrudo = m[1] ?? m[2] ?? "";
      if (!valorCrudo) continue;
      const limpio = limpiarRefsNoColor(valorCrudo);
      const coincidencias = limpio.match(REGEX_COLOR_NOMBRADO);
      if (coincidencias && coincidencias.length > 0) {
        hallazgos.push({
          regla: "sin-color-nombrado",
          archivo: rel,
          linea: calcularLinea(sinComentarios, m.index),
          detalle: `${[...new Set(coincidencias.map((c) => c.toLowerCase()))].join(", ")} en: ${primeraLineaSnippet(sinComentarios, m.index)}`,
        });
      }
    }
  }
}

function revisarCoincidencias(texto, regex, regla, rel, hallazgos) {
  regex.lastIndex = 0;
  let m;
  while ((m = regex.exec(texto)) !== null) {
    hallazgos.push({
      regla,
      archivo: rel,
      linea: calcularLinea(texto, m.index),
      detalle: primeraLineaSnippet(texto, m.index),
    });
  }
}

function revisarTargetBlank(contenido, rel, hallazgos) {
  const regexTag = /<a\b[^>]*target\s*=\s*(?:["']_blank["']|\{\s*["']_blank["']\s*\})[^>]*>/gi;
  let m;
  while ((m = regexTag.exec(contenido)) !== null) {
    const tag = m[0];
    const relMatch = tag.match(/rel\s*=\s*(?:["']([^"']*)["']|\{\s*["']([^"']*)["']\s*\})/i);
    const tokens = (relMatch?.[1] ?? relMatch?.[2] ?? "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!tokens.includes("noopener") || !tokens.includes("noreferrer")) {
      hallazgos.push({
        regla: "sin-target-blank-inseguro",
        archivo: rel,
        linea: calcularLinea(contenido, m.index),
        detalle: tag.replace(/\s+/g, " ").trim(),
      });
    }
  }
}

function revisarWindowOpen(sinComentarios, rel, hallazgos) {
  REGEX_WINDOW_OPEN.lastIndex = 0;
  let m;
  while ((m = REGEX_WINDOW_OPEN.exec(sinComentarios)) !== null) {
    const inicioMatch = m[0];
    // Excluye llamadas `algo.open(...)` que no sean `window.open` / `globalThis.open`.
    const charAntes = m.index > 0 ? sinComentarios[m.index - 1] : "";
    if (!/^(?:window|globalThis)\./.test(inicioMatch) && charAntes === ".") {
      continue;
    }
    if (!/^(?:window|globalThis)\./.test(inicioMatch)) {
      continue;
    }
    const idxPar = m.index + m[0].length - 1;
    let depth = 0;
    let cierre = -1;
    for (let i = idxPar; i < sinComentarios.length; i += 1) {
      const ch = sinComentarios[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          cierre = i;
          break;
        }
      }
    }
    const args = cierre === -1 ? sinComentarios.slice(idxPar) : sinComentarios.slice(idxPar, cierre + 1);
    if (!/\bnoopener\b/i.test(args)) {
      hallazgos.push({
        regla: "sin-window-open-inseguro",
        archivo: rel,
        linea: calcularLinea(sinComentarios, m.index),
        detalle: primeraLineaSnippet(sinComentarios, m.index),
      });
    }
  }
}

function extraerCopyVisibleTsx(linea) {
  const fragmentos = [];
  if (esLineaInternaNoCopy(linea)) return fragmentos;
  const regexJsx = />([^<>{}]+)</g;
  let m;
  while ((m = regexJsx.exec(linea)) !== null) {
    const txt = m[1].trim();
    if (txt) fragmentos.push(txt);
  }
  const regexLit = /(["'`])((?:\\.|(?!\1).)+)\1/g;
  while ((m = regexLit.exec(linea)) !== null) {
    const val = m[2].trim();
    if (!val || val.includes("/") || val.startsWith("data-") || val.includes("_")) continue;
    if (/^[a-z0-9.:-]+$/.test(val) && !val.includes(" ")) continue;
    fragmentos.push(val);
  }
  return fragmentos;
}

const hallazgos = [];
const archivos = listarArchivos(DIR_SRC);

for (const abs of archivos) {
  const rel = path.relative(RAIZ, abs).replaceAll("\\", "/");
  const crudo = fs.readFileSync(abs, "utf8").replaceAll("\r\n", "\n");
  const esCss = rel.endsWith(".css");
  const permiteHex = ARCHIVOS_PERMITIDOS_HEX.has(rel);
  const permiteSonner = ARCHIVOS_PERMITIDOS_SONNER.has(rel);
  const revisaDinero = rel.startsWith("src/componentes/") || rel.startsWith("src/lib/");

  const sinComentarios = quitarComentariosConservandoLineas(crudo, esCss);
  const sinCadenas = esCss ? sinComentarios : quitarLiteralesCadena(sinComentarios);

  if (!permiteHex) {
    revisarColoresNombrados(sinComentarios, esCss, rel, hallazgos);
  }

  if (!esCss) {
    if (rel.endsWith(".tsx") && !ARCHIVOS_PERMITIDOS_STYLE_INLINE.has(rel)) {
      revisarCoincidencias(sinCadenas, REGEX_STYLE_INLINE_OBJ, "sin-style-inline", rel, hallazgos);
    }
    revisarTargetBlank(sinComentarios, rel, hallazgos);
    revisarWindowOpen(sinComentarios, rel, hallazgos);
    revisarCoincidencias(sinCadenas, /\bdangerouslySetInnerHTML\b/g, "sin-xss", rel, hallazgos);
    revisarCoincidencias(sinCadenas, REGEX_EVAL_O_DOM_INSEGURO, "sin-eval-o-innerhtml", rel, hallazgos);
    revisarCoincidencias(sinCadenas, REGEX_POPUP_NATIVO, "sin-popup-nativo", rel, hallazgos);
    revisarCoincidencias(sinCadenas, REGEX_CONSOLE_LOG, "sin-console", rel, hallazgos);
    if (!permiteSonner) {
      revisarCoincidencias(sinComentarios, REGEX_IMPORT_SONNER, "sin-sonner-fuera-ssot", rel, hallazgos);
    }
    if (revisaDinero) {
      revisarCoincidencias(sinCadenas, REGEX_FLOTANTES_DINERO, "sin-flotantes-dinero", rel, hallazgos);
    }
  }

  const lineasCrudas = crudo.split("\n");
  const lineasLimpias = sinComentarios.split("\n");
  let enBloqueAvanzado = false;
  let enImportMultilinea = false;

  for (let i = 0; i < lineasLimpias.length; i += 1) {
    const raw = lineasCrudas[i] ?? "";
    const limpia = lineasLimpias[i] ?? "";
    const t = limpia.trim();

    if (raw.includes("verificar-ui:permitir-jerga-inicio")) enBloqueAvanzado = true;
    if (raw.includes("verificar-ui:permitir-jerga-fin")) {
      enBloqueAvanzado = false;
      continue;
    }

    if (enImportMultilinea) {
      if (/from\s+["']/.test(limpia)) enImportMultilinea = false;
      continue;
    }
    if (!esCss && /^import\b/.test(t) && !/from\s+["']/.test(t) && !t.includes(";")) {
      enImportMultilinea = true;
      continue;
    }

    if (/\btabla-wrap\b/.test(limpia)) {
      hallazgos.push({ regla: "sin-tabla-wrap", archivo: rel, linea: i + 1, detalle: t });
    }

    if (!permiteHex) {
      const esPlaceholderEjemplo = /placeholder\s*=/i.test(limpia);
      const matchesHex = limpia.match(REGEX_HEX)?.filter((h) => {
        if (esPlaceholderEjemplo && /^#\d{3,4}$/.test(h)) return false;
        return true;
      });
      if (matchesHex && matchesHex.length > 0) {
        hallazgos.push({
          regla: "sin-hex-literal",
          archivo: rel,
          linea: i + 1,
          detalle: `${matchesHex.join(", ")} en: ${t}`,
        });
      }
      const matchesFn = limpia.match(REGEX_COLOR_FN);
      if (matchesFn && matchesFn.length > 0) {
        hallazgos.push({
          regla: "sin-color-literal",
          archivo: rel,
          linea: i + 1,
          detalle: `${matchesFn.join(", ")} en: ${t}`,
        });
      }
    }

    if (!esCss && !enBloqueAvanzado && t) {
      const fragmentos = extraerCopyVisibleTsx(limpia);
      for (const frag of fragmentos) {
        if (rel.startsWith("src/lib/") && !frag.includes(" ")) continue;
        for (const { etiqueta, regex } of PALABRAS_TECNICAS_PROHIBIDAS) {
          if (regex.test(frag)) {
            hallazgos.push({
              regla: `copy-tecnico(${etiqueta})`,
              archivo: rel,
              linea: i + 1,
              detalle: frag,
            });
          }
        }
      }
    }
  }
}

if (hallazgos.length > 0) {
  console.error(`[FALLO] verificar-ui encontró ${hallazgos.length} incumplimiento(s):`);
  for (const h of hallazgos) {
    console.error(`  - [${h.regla}] ${h.archivo}:${h.linea} → ${h.detalle}`);
  }
  process.exit(1);
}

console.log(`[OK] verificar-ui limpio (${archivos.length} archivos revisados en src/).`);
