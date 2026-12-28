/**
 * Gate estático de diseño, seguridad UI y copy humano (`es-AR`) para Mostrador.
 *
 * Verifica en `src/` (excluyendo `*.test.*` y `src/test-utils/`):
 * 1. Cero colores literales (`#RGB`/`#RGBA`/`#RRGGBB`/`#RRGGBBAA`, `rgb()`, `rgba()`,
 *    `hsl()`, `hsla()`, `oklch()`, `oklab()`, `hwb()`, `lab()`, `lch()`) fuera de `src/estilos/tokens.css`.
 * 2. Cero usos del typo histórico `.tabla-wrap`.
 * 3. Cero usos de `dangerouslySetInnerHTML`, popups nativos (`alert`/`confirm`/`prompt`),
 *    `console.log`/`debug`/`info` ni `target="_blank"` sin `rel="noopener noreferrer"`.
 * 4. Cero términos técnicos prohibidos en copy visible de UI estándar y strings de usuario
 *    en `src/lib/` (permitidos únicamente en el módulo de diagnóstico avanzado).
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

const ARCHIVOS_PERMITIDOS_HEX = new Set([
  "src/estilos/tokens.css",
]);

const ARCHIVOS_EXCLUIDOS_COPY = new Set([
  // Identificadores técnicos de diagnóstico viven únicamente aquí.
  "src/componentes/configuracion/SeccionDiagnostico.tsx",
]);

const EXTENSIONES_REVISADAS = new Set([".ts", ".tsx", ".css"]);

const REGEX_HEX = /(?<![\w/&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g;
const REGEX_COLOR_FN = /\b(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch)\s*\(/gi;
const REGEX_POPUP_NATIVO = /(?:^|[^\w.$])(?:(?:window|globalThis|self)\.)?(?:alert|confirm|prompt)\s*\(/;
const REGEX_CONSOLE_LOG = /\bconsole\.(?:log|debug|info)\s*\(/;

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

function esLineaComentario(linea) {
  const t = linea.trim();
  return t.startsWith("//") || t.startsWith("/*") || t.startsWith("*") || t.startsWith("*/");
}

function quitarComentariosInline(linea) {
  // Evita tocar `https://` o strings literales; solo recorta comentarios CSS `/* ... */` inline.
  return linea.replace(/\/\*.*?\*\//g, "");
}

function quitarLiteralesCadena(linea) {
  return linea.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
}

function esLineaInternaNoCopy(linea) {
  const t = linea.trim();
  if (
    t.startsWith("import ") ||
    t.startsWith("export type ") ||
    t.startsWith("export interface ") ||
    t.startsWith("interface ") ||
    t.startsWith("type ") ||
    t.startsWith("console.") ||
    /^\}?\s*from\s+["']/.test(t)
  ) {
    return true;
  }
  return false;
}

function calcularLinea(texto, indice) {
  let linea = 1;
  for (let i = 0; i < indice; i += 1) {
    if (texto.charCodeAt(i) === 10) linea += 1;
  }
  return linea;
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

/**
 * Extrae fragmentos candidatos a copy visible en archivos TS/TSX:
 * - texto JSX entre `>` y `<`
 * - literales entre comillas en props de texto o mensajes (`placeholder`, `title`, `aria-label`, `toast.`, etc.)
 */
function extraerCopyVisibleTsx(linea) {
  const fragmentos = [];
  const sinComentarios = quitarComentariosInline(linea);
  if (esLineaComentario(sinComentarios) || esLineaInternaNoCopy(sinComentarios)) {
    return fragmentos;
  }
  // Texto dentro de JSX simple (`>Texto<`)
  const regexJsx = />([^<>{}]+)</g;
  let m;
  while ((m = regexJsx.exec(sinComentarios)) !== null) {
    const txt = m[1].trim();
    if (txt) fragmentos.push(txt);
  }
  // Literales de texto visibles (`"..."` o `'...'`) que NO parezcan paths ni comandos ni URLs
  const regexLit = /(["'`])((?:\\.|(?!\1).)+)\1/g;
  while ((m = regexLit.exec(sinComentarios)) !== null) {
    const val = m[2].trim();
    if (!val || val.includes("/") || val.startsWith("data-") || val.includes("_")) continue;
    // Ignora identificadores técnicos exactos en minúscula (códigos de error, rutas hash, etc.)
    if (/^[a-z0-9.:-]+$/.test(val) && !val.includes(" ")) continue;
    fragmentos.push(val);
  }
  return fragmentos;
}

const hallazgos = [];
const archivos = listarArchivos(DIR_SRC);

for (const abs of archivos) {
  const rel = path.relative(RAIZ, abs).replaceAll("\\", "/");
  const contenido = fs.readFileSync(abs, "utf8").replaceAll("\r\n", "\n");
  const lineas = contenido.split("\n");
  const esCss = rel.endsWith(".css");
  const permiteHex = ARCHIVOS_PERMITIDOS_HEX.has(rel);
  const excluyeCopy = ARCHIVOS_EXCLUIDOS_COPY.has(rel) || esCss;

  let enBloqueComentario = false;
  let enBloqueAvanzado = false;
  let enImportMultilinea = false;

  if (!esCss) {
    revisarTargetBlank(contenido, rel, hallazgos);
  }

  for (let i = 0; i < lineas.length; i += 1) {
    const linea = lineas[i];
    const t = linea.trim();

    if (enBloqueComentario) {
      if (t.includes("*/")) enBloqueComentario = false;
      continue;
    }
    if (t.startsWith("/*")) {
      if (!t.includes("*/")) enBloqueComentario = true;
      continue;
    }
    if (esLineaComentario(linea)) continue;

    // Permite marcar explícitamente un bloque de diagnóstico técnico.
    if (t.includes("verificar-ui:permitir-jerga-inicio")) enBloqueAvanzado = true;
    if (t.includes("verificar-ui:permitir-jerga-fin")) {
      enBloqueAvanzado = false;
      continue;
    }

    const limpia = quitarComentariosInline(linea);
    const sinCadenas = esCss ? limpia : quitarLiteralesCadena(limpia);

    if (enImportMultilinea) {
      if (/from\s+["']/.test(limpia)) enImportMultilinea = false;
      continue;
    }
    if (/^import\b/.test(t) && !/from\s+["']/.test(t) && !t.includes(";")) {
      enImportMultilinea = true;
      continue;
    }

    if (limpia.includes("dangerouslySetInnerHTML")) {
      hallazgos.push({ regla: "sin-xss", archivo: rel, linea: i + 1, detalle: t });
    }

    if (!esCss && REGEX_POPUP_NATIVO.test(sinCadenas)) {
      hallazgos.push({ regla: "sin-popup-nativo", archivo: rel, linea: i + 1, detalle: t });
    }

    if (!esCss && REGEX_CONSOLE_LOG.test(sinCadenas)) {
      hallazgos.push({ regla: "sin-console", archivo: rel, linea: i + 1, detalle: t });
    }

    if (/\btabla-wrap\b/.test(limpia)) {
      hallazgos.push({ regla: "sin-tabla-wrap", archivo: rel, linea: i + 1, detalle: t });
    }

    if (!permiteHex) {
      const esPlaceholderEjemplo = /placeholder\s*=/i.test(limpia);
      const matchesHex = limpia.match(REGEX_HEX)?.filter((h) => {
        // Evita falso positivo en ejemplos de comprobante como `transferencia #1234` o `ticket #100`.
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

    if (!excluyeCopy && !enBloqueAvanzado) {
      const fragmentos = extraerCopyVisibleTsx(limpia);
      for (const frag of fragmentos) {
        // En `src/lib/`, omite rutas, nombres de archivo o identificadores técnicos sin espacios.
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
