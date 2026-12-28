/**
 * Gate estático de diseño, seguridad UI y copy humano (`es-AR`) para Mostrador.
 *
 * Verifica en `src/` (excluyendo `*.test.*` y `src/test-utils/`):
 * 1. Cero colores hexadecimales literales (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`)
 *    fuera de `src/estilos/tokens.css`.
 * 2. Cero usos del typo histórico `.tabla-wrap`.
 * 3. Cero usos de `dangerouslySetInnerHTML`.
 * 4. Cero términos técnicos prohibidos en copy visible de UI estándar
 *    (permitidos únicamente en el módulo de diagnóstico avanzado).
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

function esLineaInternaNoCopy(linea) {
  const t = linea.trim();
  if (
    t.startsWith("import ") ||
    t.startsWith("export type ") ||
    t.startsWith("export interface ") ||
    t.startsWith("interface ") ||
    t.startsWith("type ") ||
    t.startsWith("console.")
  ) {
    return true;
  }
  // Excluye bloques de tipo/código JS que solo nombran `mostrador_...` o `data-...`
  return false;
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

    if (limpia.includes("dangerouslySetInnerHTML")) {
      hallazgos.push({ regla: "sin-xss", archivo: rel, linea: i + 1, detalle: t });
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
    }

    if (!excluyeCopy && !enBloqueAvanzado && !rel.startsWith("src/lib/")) {
      const fragmentos = extraerCopyVisibleTsx(limpia);
      for (const frag of fragmentos) {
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
