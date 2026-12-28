/**
 * Interceptor global de lector de código de barras USB HID (keyboard wedge) y feedback sonoro.
 *
 * Distingue ráfagas rápidas terminadas en `Enter` o `Tab` respecto del tipeo humano,
 * ignora campos editables salvo `data-scanner-ok="true"`, previene doble envío y resetea el
 * buffer antes de invocar el callback para no perder escaneos consecutivos.
 */

import { useEffect, useRef } from "react";

export interface OpcionesEscanerHid {
  activo?: boolean | undefined;
  /** Prefijo opcional configurado en el lector (se recorta antes de emitir el código). */
  prefijo?: string | undefined;
  /** Longitud mínima del código aceptado (por defecto 4 caracteres). */
  minLongitud?: number | undefined;
  /** Máximo intervalo entre teclas consecutivas de una misma ráfaga (por defecto 65 ms). */
  maxIntervaloMs?: number | undefined;
}

/** Reproduce un tono breve vía Web Audio API sin lanzar errores si está bloqueada o ausente. */
export function reproducirBeepEscaner(tipo: "ok" | "error"): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tipo === "ok" ? "sine" : "sawtooth";
    osc.frequency.value = tipo === "ok" ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const ahora = ctx.currentTime;
    const duracion = tipo === "ok" ? 0.08 : 0.16;
    osc.start(ahora);
    osc.stop(ahora + duracion);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Entornos sin hardware de audio (tests o navegador sin gesto de usuario).
  }
}

function esCampoEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return target.dataset.scannerOk !== "true";
  }
  const ce = target.getAttribute("contenteditable");
  return target.isContentEditable || (ce !== null && ce !== "false");
}

/**
 * Hook global de escáner HID compatible con llamadas legacy `(onCodigo, boolean)`
 * y con objeto de opciones `{ activo, prefijo, minLongitud, maxIntervaloMs }`.
 */
export function useEscanerHidGlobal(
  onCodigo: (codigo: string) => void,
  activoOOpciones: boolean | OpcionesEscanerHid = true,
) {
  const opts: OpcionesEscanerHid =
    typeof activoOOpciones === "boolean" ? { activo: activoOOpciones } : activoOOpciones;
  const activo = opts.activo ?? true;
  const prefijo = opts.prefijo ?? "";
  const minLongitud = opts.minLongitud ?? 4;
  const maxIntervaloMs = opts.maxIntervaloMs ?? 65;

  const bufferRef = useRef("");
  const ultimoTsRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const callbackRef = useRef(onCodigo);
  callbackRef.current = onCodigo;

  useEffect(() => {
    if (!activo) {
      bufferRef.current = "";
      ultimoTsRef.current = 0;
      return;
    }

    function limpiarTimer() {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }

    function reiniciarBuffer() {
      bufferRef.current = "";
      ultimoTsRef.current = 0;
      limpiarTimer();
    }

    function manejarTecla(ev: KeyboardEvent) {
      if (esCampoEditable(ev.target)) {
        reiniciarBuffer();
        return;
      }

      const ahora = performance.now();
      const gap = ultimoTsRef.current === 0 ? Infinity : ahora - ultimoTsRef.current;

      if (ev.key === "Enter" || ev.key === "Tab") {
        let codigo = bufferRef.current;
        const esRafaga = gap <= maxIntervaloMs;
        reiniciarBuffer();

        if (!esRafaga || codigo.length === 0) return;

        if (prefijo) {
          if (!codigo.startsWith(prefijo)) return;
          codigo = codigo.slice(prefijo.length);
        }

        if (codigo.length >= minLongitud) {
          ev.preventDefault();
          ev.stopPropagation();
          callbackRef.current(codigo);
        }
        return;
      }

      if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        ultimoTsRef.current = ahora;
        if (gap > maxIntervaloMs) {
          bufferRef.current = ev.key;
        } else {
          bufferRef.current += ev.key;
        }
        limpiarTimer();
        timerRef.current = window.setTimeout(() => {
          reiniciarBuffer();
        }, Math.max(maxIntervaloMs * 3, 220));
      } else if (ev.key === "Escape") {
        reiniciarBuffer();
      }
    }

    window.addEventListener("keydown", manejarTecla, true);
    return () => {
      window.removeEventListener("keydown", manejarTecla, true);
      reiniciarBuffer();
    };
  }, [activo, prefijo, minLongitud, maxIntervaloMs]);
}
