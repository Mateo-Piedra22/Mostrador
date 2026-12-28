/**
 * Selector de rango de fechas con presets argentinos (hora local UTC-3).
 */

import { hoyArgentinaYmd, inicioMesArgentinaYmd, parsearEnteroNoNegativo } from "../../lib/dinero";
import { AvisoEnLinea } from "./AvisoEnLinea";

function desplazarDias(ymd: string, delta: number): string {
  const [y = 2026, m = 1, d = 1] = ymd.split("-").map((s) => parsearEnteroNoNegativo(s) ?? 1);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function rangoMesPasado(hoy: string): { desde: string; hasta: string } {
  const [y = 2026, m = 1] = hoy.split("-").map((s) => parsearEnteroNoNegativo(s) ?? 1);
  const primero = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  const ultimo = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  return { desde: primero, hasta: ultimo };
}

export function DateRangePicker({
  desde,
  hasta,
  onChange,
}: {
  desde: string;
  hasta: string;
  onChange: (desde: string, hasta: string) => void;
}) {
  const hoy = hoyArgentinaYmd();
  const rangoInvalido = Boolean(desde && hasta && desde > hasta);

  return (
    <div className="form-stack" style={{ gap: 8 }}>
      <div className="acciones-fila" role="group" aria-label="Períodos rápidos">
        <button type="button" className="btn btn-sm" onClick={() => onChange(hoy, hoy)}>
          Hoy
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const ayer = desplazarDias(hoy, -1);
            onChange(ayer, ayer);
          }}
        >
          Ayer
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange(desplazarDias(hoy, -6), hoy)}
        >
          7 días
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange(desplazarDias(hoy, -29), hoy)}
        >
          30 días
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange(inicioMesArgentinaYmd(), hoy)}
        >
          Este mes
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const r = rangoMesPasado(hoy);
            onChange(r.desde, r.hasta);
          }}
        >
          Mes pasado
        </button>
      </div>
      <div className="acciones-fila">
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.86rem" }}>
          Desde
          <input
            type="date"
            aria-invalid={rangoInvalido || undefined}
            value={desde}
            onChange={(e) => onChange(e.target.value, hasta)}
          />
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.86rem" }}>
          Hasta
          <input
            type="date"
            aria-invalid={rangoInvalido || undefined}
            value={hasta}
            onChange={(e) => onChange(desde, e.target.value)}
          />
        </label>
      </div>
      {rangoInvalido && (
        <AvisoEnLinea tono="warn">
          La fecha inicial no puede ser posterior a la fecha final.
        </AvisoEnLinea>
      )}
    </div>
  );
}
