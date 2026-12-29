/**
 * Interceptor global de lector de código de barras USB HID v2 (keyboard wedge),
 * mapeo US ASCII (`ev.code` + `CapsLock`), parsers GS1-128 / QR fiscal ARCA / QR interno,
 * cola FIFO serializada y feedback sonoro con `AudioContext` singleton.
 */

import { useEffect, useRef } from "react";
import { parsearEnteroNoNegativo } from "./dinero";

export type TipoTerminadorHid = "enter" | "tab" | "ambos";

export interface ConfigEscanerHid {
  prefijo: string;
  sufijo: string;
  terminador: TipoTerminadorHid;
  tolerancia_ms: number;
  usar_mapa_us: boolean;
  sonido_habilitado: boolean;
  calibrado: boolean;
}

export const CONFIG_ESCANER_HID_DEFAULT: ConfigEscanerHid = {
  prefijo: "",
  sufijo: "",
  terminador: "ambos",
  tolerancia_ms: 65,
  usar_mapa_us: true,
  sonido_habilitado: true,
  calibrado: false,
};

export interface StatsRafagaHid {
  codigoCrudo: string;
  codigoMapeado: string;
  velocidadMsPorChar: number;
  prefijoDetectado: string;
  sufijoDetectado: string;
  terminador: "Enter" | "Tab";
  longitud: number;
}

export interface OpcionesEscanerHid {
  activo?: boolean | undefined;
  /** Prefijo opcional configurado en el lector (se recorta antes de emitir el código). */
  prefijo?: string | undefined;
  /** Sufijo opcional configurado en el lector (se recorta antes de emitir el código). */
  sufijo?: string | undefined;
  /** Terminador aceptado al cerrar la ráfaga (`enter`, `tab` o `ambos`). */
  terminador?: TipoTerminadorHid | undefined;
  /** Longitud mínima del código aceptado (por defecto 4 caracteres). */
  minLongitud?: number | undefined;
  /** Máximo intervalo entre teclas consecutivas de una misma ráfaga (por defecto 65 ms). */
  maxIntervaloMs?: number | undefined;
  /** Mapea `ev.code` a layout US ASCII para evitar corrupción en teclados `es-AR`. */
  usarMapaUs?: boolean | undefined;
  /** Pausa automáticamente el escáner mientras haya un `<dialog open>` en pantalla. */
  pausarConDialogo?: boolean | undefined;
  /** Callback de diagnóstico para el calibrador HID en vivo. */
  onStats?: ((stats: StatsRafagaHid) => void) | undefined;
}

export type ResultadoLecturaEscaner =
  | { tipo: "presupuesto"; id: number; raw: string }
  | { tipo: "venta"; id: number; raw: string }
  | { tipo: "qr_arca"; url: string; datos: Record<string, unknown> | null; raw: string }
  | {
      tipo: "gs1";
      gtin: string | null;
      lote: string | null;
      vencimiento: string | null;
      raw: string;
    }
  | { tipo: "codigo"; codigo: string; esBalanzaEan13: boolean; raw: string };

let audioCtxSingleton: AudioContext | null = null;

function obtenerAudioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    if (audioCtxSingleton && audioCtxSingleton.state !== "closed") {
      return audioCtxSingleton;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtxSingleton = new Ctx();
    return audioCtxSingleton;
  } catch {
    return null;
  }
}

/** Reproduce un tono breve vía Web Audio API reutilizando un `AudioContext` singleton. */
export function reproducirBeepEscaner(
  tipo: "ok" | "warn" | "error",
  habilitado = true,
): void {
  if (!habilitado) return;
  try {
    const ctx = obtenerAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    if (tipo === "ok") {
      osc.type = "sine";
      osc.frequency.value = 880;
    } else if (tipo === "warn") {
      osc.type = "triangle";
      osc.frequency.value = 587;
    } else {
      osc.type = "sawtooth";
      osc.frequency.value = 220;
    }
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const ahora = ctx.currentTime;
    const duracion = tipo === "ok" ? 0.08 : tipo === "warn" ? 0.12 : 0.16;
    osc.start(ahora);
    osc.stop(ahora + duracion);
  } catch {
    // Entornos sin hardware de audio (tests o navegador sin gesto de usuario).
  }
}

/** Mapea un evento de teclado físico a ASCII estadounidense (evita rotura de `- / _ : =` en `es-AR`). */
export function mapearTeclaUs(ev: {
  code?: string;
  key: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  getModifierState?: (keyArg: string) => boolean;
}): string | null {
  if (ev.key === "\x1d") return "\x1d";
  if (ev.ctrlKey && (ev.key === "]" || ev.code === "BracketRight")) {
    return "\x1d";
  }

  const shift = Boolean(ev.shiftKey);
  const caps = Boolean(ev.getModifierState?.("CapsLock"));
  const code = ev.code ?? "";

  if (code.startsWith("Key") && code.length === 4) {
    const letra = code[3] ?? "";
    const mayus = shift !== caps;
    return mayus ? letra.toUpperCase() : letra.toLowerCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    const d = code[5] ?? "";
    if (!shift) return d;
    const simb: Record<string, string> = {
      "1": "!",
      "2": "@",
      "3": "#",
      "4": "$",
      "5": "%",
      "6": "^",
      "7": "&",
      "8": "*",
      "9": "(",
      "0": ")",
    };
    return simb[d] ?? ev.key;
  }
  if (code.startsWith("Numpad") && code.length === 7 && /\d/.test(code[6] ?? "")) {
    return code[6] ?? null;
  }

  const mapaFijo: Record<string, [string, string]> = {
    Minus: ["-", "_"],
    Equal: ["=", "+"],
    BracketLeft: ["[", "{"],
    BracketRight: ["]", "}"],
    Backslash: ["\\", "|"],
    Semicolon: [";", ":"],
    Quote: ["'", '"'],
    Backquote: ["`", "~"],
    Comma: [",", "<"],
    Period: [".", ">"],
    Slash: ["/", "?"],
    Space: [" ", " "],
    NumpadSubtract: ["-", "-"],
    NumpadAdd: ["+", "+"],
    NumpadDecimal: [".", "."],
    NumpadDivide: ["/", "/"],
    NumpadMultiply: ["*", "*"],
  };
  const par = mapaFijo[code];
  if (par) return shift ? par[1] : par[0];

  if (ev.key.length === 1) return ev.key;
  return null;
}

function decodificarBase64Utf8(b64: string): string | null {
  try {
    const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
    const bin = atob(norm + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function diasEnMes(anio: number, mes: number): number {
  // Día 0 del mes siguiente (mes 1..12) devuelve el último día real del mes considerando bisiestos.
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

function normalizarFechaGs1(yyMmDd: string): string | null {
  if (!/^\d{6}$/.test(yyMmDd)) return null;
  const yy = parsearEnteroNoNegativo(yyMmDd.slice(0, 2));
  const mm = parsearEnteroNoNegativo(yyMmDd.slice(2, 4));
  const dd = parsearEnteroNoNegativo(yyMmDd.slice(4, 6));
  if (yy === null || mm === null || dd === null || mm < 1 || mm > 12) return null;
  const anio = 2000 + yy;
  const maxDia = diasEnMes(anio, mm);
  // Según GS1-128 AI (17), día "00" representa el último día del mes indicado.
  const diaFinal = dd === 0 ? maxDia : dd;
  if (diaFinal < 1 || diaFinal > maxDia) return null;
  return `${String(anio)}-${String(mm).padStart(2, "0")}-${String(diaFinal).padStart(2, "0")}`;
}

/**
 * Parser estructurado para lecturas de pistola HID o cámara móvil:
 * - QR interno de presupuesto: `MST-PRES:<id>`
 * - QR interno de ticket/venta: `MST-VTA:<id>`
 * - QR fiscal ARCA (ex-AFIP): `https://www.arca.gob.ar/fe/qr/?p=...`
 * - Código GS1-128 con separador `\x1D` (`Ctrl+]`) o paréntesis `(01)...(10)...(17)...`
 * - Código lineal estándar / etiqueta de balanza EAN-13 (prefijos 20–29).
 */
export function parsearCodigoEscaner(raw: string): ResultadoLecturaEscaner {
  const limpio = raw.trim();

  const mPres = /^MST-PRES:(\d+)$/i.exec(limpio);
  if (mPres) {
    const id = parsearEnteroNoNegativo(mPres[1] ?? "");
    if (id && id > 0) return { tipo: "presupuesto", id, raw: limpio };
  }

  const mVta = /^MST-VTA:(\d+)$/i.exec(limpio);
  if (mVta) {
    const id = parsearEnteroNoNegativo(mVta[1] ?? "");
    if (id && id > 0) return { tipo: "venta", id, raw: limpio };
  }

  if (/^https?:\/\/(?:www\.)?(?:arca|afip)\.gob\.ar\/fe\/qr\/?/i.test(limpio)) {
    let datos: Record<string, unknown> | null = null;
    try {
      const url = new URL(limpio);
      const p = url.searchParams.get("p");
      if (p) {
        const jsonTxt = decodificarBase64Utf8(p);
        if (jsonTxt) {
          const parsed = JSON.parse(jsonTxt) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            datos = parsed as Record<string, unknown>;
          }
        }
      }
    } catch {
      datos = null;
    }
    return { tipo: "qr_arca", url: limpio, datos, raw: limpio };
  }

  // GS1-128: formato con paréntesis `(01)GTIN(17)YYMMDD(10)LOTE` o FNC1 `\x1D`.
  if (limpio.includes("\x1d") || /^\(01\)\d{14}/.test(limpio)) {
    let gtin: string | null = null;
    let lote: string | null = null;
    let vencimiento: string | null = null;

    if (/^\(01\)/.test(limpio)) {
      const m01 = /\(01\)(\d{14})/.exec(limpio);
      const m17 = /\(17\)(\d{6})/.exec(limpio);
      const m10 = /\(10\)([^(]+)/.exec(limpio);
      gtin = m01?.[1] ?? null;
      vencimiento = m17?.[1] ? normalizarFechaGs1(m17[1]) : null;
      lote = m10?.[1]?.trim() ?? null;
    } else {
      let i = 0;
      let src = limpio;
      while (src.startsWith("\x1d")) src = src.slice(1);
      while (i < src.length) {
        if (src[i] === "\x1d") {
          i += 1;
          continue;
        }
        const ai = src.slice(i, i + 2);
        if (ai === "01" && i + 16 <= src.length) {
          gtin = src.slice(i + 2, i + 16);
          i += 16;
        } else if (ai === "17" && i + 8 <= src.length) {
          vencimiento = normalizarFechaGs1(src.slice(i + 2, i + 8));
          i += 8;
        } else if (ai === "10") {
          const fin = src.indexOf("\x1d", i + 2);
          const nextIdx = fin === -1 ? src.length : fin;
          lote = src.slice(i + 2, nextIdx).trim() || null;
          i = nextIdx + 1;
        } else {
          const fin = src.indexOf("\x1d", i);
          i = fin === -1 ? src.length : fin + 1;
        }
      }
    }

    if (gtin || lote || vencimiento) {
      return { tipo: "gs1", gtin, lote, vencimiento, raw: limpio };
    }
  }

  const soloSinGs = limpio.replaceAll("\x1d", "");
  const esBalanzaEan13 = /^2[0-9]\d{11}$/.test(soloSinGs);
  return { tipo: "codigo", codigo: soloSinGs, esBalanzaEan13, raw: limpio };
}

/** Cola FIFO para procesar lecturas rápidas de escáner de manera estrictamente serializada. */
export interface ColaFifoAsync {
  encolar: <T>(tarea: () => Promise<T>) => Promise<T>;
  pendientes: () => number;
}

export function crearColaFifoAsync(): ColaFifoAsync {
  let cadena: Promise<unknown> = Promise.resolve();
  let enCurso = 0;

  return {
    encolar<T>(tarea: () => Promise<T>): Promise<T> {
      enCurso += 1;
      const resultado = cadena.then(
        () => tarea(),
        () => tarea(),
      );
      cadena = resultado.finally(() => {
        enCurso = Math.max(0, enCurso - 1);
      });
      return resultado;
    },
    pendientes: () => enCurso,
  };
}

const TIPOS_INPUT_PROTEGIDOS = new Set([
  "number",
  "tel",
  "password",
  "email",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
]);

const INPUT_MODES_PROTEGIDOS = new Set(["numeric", "decimal", "tel"]);

function esCampoNumericoOProtegido(el: HTMLElement): boolean {
  if (el.dataset.noScanner === "true" || el.dataset.numerico === "true") return true;
  if (el.getAttribute("role") === "spinbutton") return true;
  if (el instanceof HTMLInputElement) {
    if (TIPOS_INPUT_PROTEGIDOS.has(el.type.toLowerCase())) return true;
    const mode = (el.inputMode || el.getAttribute("inputmode") || "").toLowerCase();
    if (INPUT_MODES_PROTEGIDOS.has(mode)) return true;
  }
  return false;
}

function esCampoEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    if (esCampoNumericoOProtegido(target)) return true;
    return target.dataset.scannerOk !== "true";
  }
  const ce = target.getAttribute("contenteditable");
  return target.isContentEditable || (ce !== null && ce !== "false");
}

function esFormatoEstructuradoHid(codigo: string): boolean {
  return (
    codigo.includes("\x1d") ||
    /^MST-(?:PRES|VTA):\d+$/i.test(codigo) ||
    /^https?:\/\/(?:www\.)?(?:arca|afip)\.gob\.ar\/fe\/qr\/?/i.test(codigo) ||
    /^\(01\)\d{14}/.test(codigo)
  );
}

/**
 * Distingue ráfagas reales de pistola HID frente a escritura humana rápida
 * (ej. tipear "coca" + Enter/Tab en el buscador del POS).
 */
function esCodigoHidPlausible(
  codigoFinal: string,
  opts: {
    tienePrefijo: boolean;
    enInputScannerOk: boolean;
    minLongitud: number;
    velocidadMsPorChar: number;
    maxIntervaloMs: number;
  },
): boolean {
  if (codigoFinal.trim().length === 0) return false;
  if (opts.tienePrefijo) {
    return codigoFinal.length >= opts.minLongitud;
  }
  if (esFormatoEstructuradoHid(codigoFinal)) {
    return true;
  }
  if (opts.enInputScannerOk) {
    if (/\s/.test(codigoFinal)) return false;
    if (codigoFinal.length < Math.max(opts.minLongitud, 6)) return false;
    const topeVelocidad = Math.min(opts.maxIntervaloMs, 45);
    if (opts.velocidadMsPorChar > topeVelocidad) return false;
    if (/^\d+$/.test(codigoFinal)) return true;
    return /^[A-Za-z0-9\-_.:/=+]+$/.test(codigoFinal) && /\d/.test(codigoFinal);
  }
  if (codigoFinal.length < opts.minLongitud) return false;
  // Fuera de inputs tampoco aceptamos palabras puramente alfabéticas cortas sin prefijo.
  if (codigoFinal.length < 6 && /^[A-Za-z]+$/.test(codigoFinal)) return false;
  return true;
}

function esRafagaSeguraParaBloquearInput(
  buffer: string,
  prefijo: string,
  gap: number,
): boolean {
  if (buffer.includes("\x1d")) return true;
  if (prefijo.length > 0 && buffer.startsWith(prefijo) && buffer.length >= prefijo.length + 2) {
    return true;
  }
  return gap <= 25 && buffer.length >= 6 && /\d/.test(buffer) && !/\s/.test(buffer);
}

function hayDialogoAbierto(): boolean {
  return typeof document !== "undefined" && document.querySelector("dialog[open]") !== null;
}

function restaurarInputSiCambio(el: HTMLInputElement, valorPrevio: string): void {
  if (el.value === valorPrevio) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) {
    setter.call(el, valorPrevio);
  } else {
    el.value = valorPrevio;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Hook global de escáner HID v2 compatible con `(onCodigo, boolean)` y con opciones completas.
 * Limpia automáticamente el texto de ráfaga en inputs con `data-scanner-ok="true"`.
 */
export function useEscanerHidGlobal(
  onCodigo: (codigo: string) => void,
  activoOOpciones: boolean | OpcionesEscanerHid = true,
) {
  const opts: OpcionesEscanerHid =
    typeof activoOOpciones === "boolean" ? { activo: activoOOpciones } : activoOOpciones;
  const activo = opts.activo ?? true;
  const prefijo = opts.prefijo ?? "";
  const sufijo = opts.sufijo ?? "";
  const terminador = opts.terminador ?? "ambos";
  const minLongitud = opts.minLongitud ?? 4;
  const maxIntervaloMs = opts.maxIntervaloMs ?? 65;
  const usarMapaUs = opts.usarMapaUs ?? false;
  const pausarConDialogo = opts.pausarConDialogo ?? true;

  const bufferCrudoRef = useRef("");
  const bufferMapeadoRef = useRef("");
  const primerTsRef = useRef(0);
  const ultimoTsRef = useRef(0);
  const snapshotInputRef = useRef<{ el: HTMLInputElement; valorPrevio: string } | null>(null);
  const timerRef = useRef<number | null>(null);
  const callbackRef = useRef(onCodigo);
  const onStatsRef = useRef(opts.onStats);
  callbackRef.current = onCodigo;
  onStatsRef.current = opts.onStats;

  useEffect(() => {
    if (!activo) {
      bufferCrudoRef.current = "";
      bufferMapeadoRef.current = "";
      primerTsRef.current = 0;
      ultimoTsRef.current = 0;
      snapshotInputRef.current = null;
      return;
    }

    function limpiarTimer() {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }

    function reiniciarBuffer() {
      bufferCrudoRef.current = "";
      bufferMapeadoRef.current = "";
      primerTsRef.current = 0;
      ultimoTsRef.current = 0;
      snapshotInputRef.current = null;
      limpiarTimer();
    }

    function terminadorAceptado(key: string): boolean {
      if (key === "Enter") return terminador === "enter" || terminador === "ambos";
      if (key === "Tab") return terminador === "tab" || terminador === "ambos";
      return false;
    }

    function manejarTecla(ev: KeyboardEvent) {
      if (pausarConDialogo && hayDialogoAbierto()) {
        reiniciarBuffer();
        return;
      }
      if (esCampoEditable(ev.target)) {
        reiniciarBuffer();
        return;
      }

      const ahora = performance.now();
      const gap = ultimoTsRef.current === 0 ? Infinity : ahora - ultimoTsRef.current;

      if (ev.key === "Enter" || ev.key === "Tab") {
        const codigoCrudo = bufferCrudoRef.current;
        const codigoMapeadoBase = bufferMapeadoRef.current;
        const inicio = primerTsRef.current;
        const snap = snapshotInputRef.current;
        const esRafaga = gap <= maxIntervaloMs && terminadorAceptado(ev.key);
        reiniciarBuffer();

        if (!esRafaga || codigoMapeadoBase.length === 0) return;

        let codigoFinal = codigoMapeadoBase;
        let prefijoDetectado = "";
        let sufijoDetectado = "";
        if (prefijo) {
          if (!codigoFinal.startsWith(prefijo)) return;
          prefijoDetectado = prefijo;
          codigoFinal = codigoFinal.slice(prefijo.length);
        }
        if (sufijo) {
          if (!codigoFinal.endsWith(sufijo)) return;
          sufijoDetectado = sufijo;
          codigoFinal = codigoFinal.slice(0, -sufijo.length);
        }

        const enInputScannerOk =
          snap !== null ||
          (ev.target instanceof HTMLInputElement && ev.target.dataset.scannerOk === "true");
        const duracionTotal = Math.max(0, ahora - inicio);
        const velocidadMsPorChar =
          codigoMapeadoBase.length > 1
            ? Math.round(duracionTotal / (codigoMapeadoBase.length - 1))
            : 0;

        const esPlausible = esCodigoHidPlausible(codigoFinal, {
          tienePrefijo: prefijoDetectado.length > 0,
          enInputScannerOk,
          minLongitud,
          velocidadMsPorChar,
          maxIntervaloMs,
        });

        if (esPlausible) {
          ev.preventDefault();
          ev.stopPropagation();
          if (snap) {
            restaurarInputSiCambio(snap.el, snap.valorPrevio);
          }
          onStatsRef.current?.({
            codigoCrudo,
            codigoMapeado: codigoFinal,
            velocidadMsPorChar,
            prefijoDetectado,
            sufijoDetectado,
            terminador: ev.key as "Enter" | "Tab",
            longitud: codigoFinal.length,
          });
          callbackRef.current(codigoFinal);
        }
        return;
      }

      const esFnc1 = ev.key === "\x1d" || (ev.ctrlKey && (ev.key === "]" || ev.code === "BracketRight"));
      const esDead = ev.key === "Dead";
      const esCharNormal =
        esFnc1 || (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey);

      if (esDead && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        const charDeadMapeado = usarMapaUs ? mapearTeclaUs(ev) : null;
        if (charDeadMapeado !== null) {
          const cambioInput =
            ev.target instanceof HTMLInputElement &&
            snapshotInputRef.current !== null &&
            snapshotInputRef.current.el !== ev.target;
          if (gap > maxIntervaloMs || cambioInput) {
            primerTsRef.current = ahora;
            bufferCrudoRef.current = charDeadMapeado;
            bufferMapeadoRef.current = charDeadMapeado;
            snapshotInputRef.current =
              ev.target instanceof HTMLInputElement && ev.target.dataset.scannerOk === "true"
                ? { el: ev.target, valorPrevio: ev.target.value }
                : null;
          } else {
            bufferCrudoRef.current += charDeadMapeado;
            bufferMapeadoRef.current += charDeadMapeado;
            if (
              snapshotInputRef.current &&
              esRafagaSeguraParaBloquearInput(bufferMapeadoRef.current, prefijo, gap)
            ) {
              ev.preventDefault();
            }
          }
          ultimoTsRef.current = ahora;
          limpiarTimer();
          timerRef.current = window.setTimeout(() => {
            reiniciarBuffer();
          }, Math.max(maxIntervaloMs * 3, 220));
        } else if (gap <= maxIntervaloMs && bufferMapeadoRef.current.length > 0) {
          // Tecla muerta sin código US mapeable: conservar el timing de la ráfaga sin ensuciar el buffer.
          ultimoTsRef.current = ahora;
          limpiarTimer();
          timerRef.current = window.setTimeout(() => {
            reiniciarBuffer();
          }, Math.max(maxIntervaloMs * 3, 220));
        }
        return;
      }

      if (esCharNormal) {
        const charCrudo = esFnc1 ? "\x1d" : ev.key;
        const charMapeado = usarMapaUs ? (mapearTeclaUs(ev) ?? charCrudo) : charCrudo;
        const cambioInput =
          ev.target instanceof HTMLInputElement &&
          snapshotInputRef.current !== null &&
          snapshotInputRef.current.el !== ev.target;

        if (gap > maxIntervaloMs || cambioInput) {
          primerTsRef.current = ahora;
          bufferCrudoRef.current = charCrudo;
          bufferMapeadoRef.current = charMapeado;
          snapshotInputRef.current =
            ev.target instanceof HTMLInputElement && ev.target.dataset.scannerOk === "true"
              ? { el: ev.target, valorPrevio: ev.target.value }
              : null;
        } else {
          bufferCrudoRef.current += charCrudo;
          bufferMapeadoRef.current += charMapeado;
          // Solo bloquea el volcado en `data-scanner-ok` cuando la ráfaga ya es inequívocamente un código.
          if (
            snapshotInputRef.current &&
            esRafagaSeguraParaBloquearInput(bufferMapeadoRef.current, prefijo, gap)
          ) {
            ev.preventDefault();
          }
        }
        ultimoTsRef.current = ahora;
        limpiarTimer();
        timerRef.current = window.setTimeout(() => {
          reiniciarBuffer();
        }, Math.max(maxIntervaloMs * 3, 220));
      } else if (
        ev.key === "Escape" ||
        ev.key === "Backspace" ||
        ev.key === "Delete" ||
        ev.key === "Home" ||
        ev.key === "End" ||
        ev.key.startsWith("Arrow")
      ) {
        reiniciarBuffer();
      }
    }

    window.addEventListener("keydown", manejarTecla, true);
    return () => {
      window.removeEventListener("keydown", manejarTecla, true);
      reiniciarBuffer();
    };
  }, [activo, prefijo, sufijo, terminador, minLongitud, maxIntervaloMs, usarMapaUs, pausarConDialogo]);
}
