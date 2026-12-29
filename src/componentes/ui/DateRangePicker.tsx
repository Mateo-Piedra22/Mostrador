/**
 * Selector de rango de fechas con presets argentinos (hora local UTC-3).
 * Bloquea la emisión de rangos inválidos (`desde > hasta`) y avisa al usuario.
 */

import { useEffect, useId, useState } from "react";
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
  const errId = useId();
  const [desdeDraft, setDesdeDraft] = useState<string | null>(null);
  const [hastaDraft, setHastaDraft] = useState<string | null>(null);

  useEffect(() => {
    setDesdeDraft(null);
    setHastaDraft(null);
  }, [desde, hasta]);

  const desdeMostrado = desdeDraft ?? desde;
  const hastaMostrado = hastaDraft ?? hasta;
  const rangoInvalido = Boolean(desdeMostrado && hastaMostrado && desdeMostrado > hastaMostrado);

  const hoy = hoyArgentinaYmd();
  const ayer = desplazarDias(hoy, -1);
  const mesPasado = rangoMesPasado(hoy);
  const presets = [
    { id: "hoy", etiqueta: "Hoy", desde: hoy, hasta: hoy },
    { id: "ayer", etiqueta: "Ayer", desde: ayer, hasta: ayer },
    { id: "7d", etiqueta: "7 días", desde: desplazarDias(hoy, -6), hasta: hoy },
    { id: "30d", etiqueta: "30 días", desde: desplazarDias(hoy, -29), hasta: hoy },
    { id: "mes", etiqueta: "Este mes", desde: inicioMesArgentinaYmd(), hasta: hoy },
    { id: "mes_pasado", etiqueta: "Mes pasado", desde: mesPasado.desde, hasta: mesPasado.hasta },
  ] as const;

  function aplicarRango(nuevoDesde: string, nuevoHasta: string) {
    if (nuevoDesde && nuevoHasta && nuevoDesde > nuevoHasta) {
      setDesdeDraft(nuevoDesde);
      setHastaDraft(nuevoHasta);
      return;
    }
    setDesdeDraft(null);
    setHastaDraft(null);
    onChange(nuevoDesde, nuevoHasta);
  }

  const hayValores = Boolean(desdeMostrado || hastaMostrado);

  return (
    <div className="date-range-picker">
      <div className="date-range-presets" role="group" aria-label="Períodos rápidos">
        {presets.map((p) => {
          const activo = !rangoInvalido && desdeMostrado === p.desde && hastaMostrado === p.hasta;
          return (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm${activo ? " btn-filtros-con-activos" : ""}`}
              aria-pressed={activo}
              onClick={() => aplicarRango(p.desde, p.hasta)}
            >
              {p.etiqueta}
            </button>
          );
        })}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label="Limpiar rango de fechas"
          disabled={!hayValores}
          onClick={() => aplicarRango("", "")}
        >
          Limpiar
        </button>
      </div>
      <div className="date-range-inputs">
        <label className="date-range-campo">
          <span>Desde</span>
          <input
            type="date"
            aria-invalid={rangoInvalido || undefined}
            aria-describedby={rangoInvalido ? errId : undefined}
            value={desdeMostrado}
            onChange={(e) => aplicarRango(e.target.value, hastaMostrado)}
          />
        </label>
        <label className="date-range-campo">
          <span>Hasta</span>
          <input
            type="date"
            aria-invalid={rangoInvalido || undefined}
            aria-describedby={rangoInvalido ? errId : undefined}
            value={hastaMostrado}
            onChange={(e) => aplicarRango(desdeMostrado, e.target.value)}
          />
        </label>
      </div>
      {rangoInvalido && (
        <div id={errId}>
          <AvisoEnLinea tono="warn">
            La fecha inicial no puede ser posterior a la fecha final.
          </AvisoEnLinea>
        </div>
      )}
    </div>
  );
}
