/**
 * Combobox buscable ARIA 1.2 con coincidencia sin tildes, subtexto, miniatura y acción `+ Crear`.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Plus, Search, X } from "lucide-react";
import { normalizarTextoBusqueda } from "../../lib/soporte";

export interface OpcionCombobox {
  valor: string;
  etiqueta: string;
  subtexto?: string | undefined;
  etiquetaExtra?: string | undefined;
}

export function Combobox({
  id: idProp,
  etiqueta,
  ariaLabel,
  opciones,
  valor,
  placeholder = "Buscar…",
  permitirLimpiar = true,
  etiquetaVacio = "Sin selección",
  onCrear,
  onChange,
}: {
  id?: string | undefined;
  etiqueta?: string | undefined;
  ariaLabel?: string | undefined;
  opciones: OpcionCombobox[];
  valor: string;
  placeholder?: string | undefined;
  permitirLimpiar?: boolean | undefined;
  etiquetaVacio?: string | undefined;
  onCrear?: ((texto: string) => void) | undefined;
  onChange: (nextValor: string) => void;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const listId = `${id}-listbox`;
  const [abierto, setAbierto] = useState(false);
  const [query, setQuery] = useState("");
  const [activa, setActiva] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimerRef = useRef<number | null>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!abierto) return;
    const el = listboxRef.current?.querySelector<HTMLElement>(`#${CSS.escape(listId)}-op-${activa}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [abierto, activa, listId]);

  const seleccionada = useMemo(
    () => opciones.find((o) => o.valor === valor) ?? null,
    [opciones, valor],
  );

  const filtradas = useMemo(() => {
    const q = normalizarTextoBusqueda(query);
    if (!q) return opciones.slice(0, 60);
    return opciones
      .filter((o) => {
        const hay = normalizarTextoBusqueda(
          `${o.etiqueta} ${o.subtexto ?? ""} ${o.etiquetaExtra ?? ""}`,
        );
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [opciones, query]);

  const mostrarCrear = Boolean(onCrear && query.trim().length >= 2 && filtradas.length === 0);
  const totalItems = filtradas.length + (mostrarCrear ? 1 : 0);

  function elegir(val: string) {
    onChange(val);
    setQuery("");
    setAbierto(false);
    setActiva(0);
  }

  function onKeyDown(ev: KeyboardEvent<HTMLInputElement>) {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (!abierto) setAbierto(true);
      setActiva((i) => (totalItems === 0 ? 0 : (i + 1) % totalItems));
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActiva((i) => (totalItems === 0 ? 0 : (i - 1 + totalItems) % totalItems));
    } else if (ev.key === "Enter" && abierto) {
      ev.preventDefault();
      const op = filtradas[activa];
      if (op) {
        elegir(op.valor);
      } else if (mostrarCrear && onCrear) {
        onCrear(query.trim());
        setQuery("");
        setAbierto(false);
      }
    } else if (ev.key === "Escape") {
      if (abierto) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      setAbierto(false);
      setQuery("");
    }
  }

  const textoMostrado = abierto ? query : (seleccionada?.etiqueta ?? "");

  return (
    <div className={etiqueta ? "campo combobox-wrap" : "combobox-wrap"}>
      {etiqueta && <label htmlFor={id}>{etiqueta}</label>}
      <div className="input-afijo">
        <span className="input-afijo-tag" aria-hidden="true">
          <Search size={14} />
        </span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-label={!etiqueta ? ariaLabel : undefined}
          aria-expanded={abierto}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={abierto && totalItems > 0 ? `${listId}-op-${activa}` : undefined}
          placeholder={seleccionada ? seleccionada.etiqueta : placeholder || etiquetaVacio}
          value={textoMostrado}
          onFocus={() => {
            if (blurTimerRef.current !== null) {
              window.clearTimeout(blurTimerRef.current);
              blurTimerRef.current = null;
            }
            setAbierto(true);
            setQuery("");
          }}
          onBlur={() => {
            if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
            blurTimerRef.current = window.setTimeout(() => {
              setAbierto(false);
              blurTimerRef.current = null;
            }, 140);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setAbierto(true);
            setActiva(0);
          }}
          onKeyDown={onKeyDown}
        />
        {permitirLimpiar && valor && (
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Limpiar selección"
            onMouseDown={(e) => {
              e.preventDefault();
              elegir("");
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {abierto && (
        <ul ref={listboxRef} id={listId} role="listbox" className="combobox-listbox">
          {filtradas.map((op, idx) => (
            <li
              key={op.valor}
              id={`${listId}-op-${idx}`}
              role="option"
              aria-selected={op.valor === valor}
              className={`combobox-opcion ${idx === activa ? "activa" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                elegir(op.valor);
              }}
            >
              <span style={{ minWidth: 0 }}>
                <strong style={{ display: "block" }} dir="auto">
                  {op.etiqueta}
                </strong>
                {op.subtexto && (
                  <small style={{ color: "var(--ink-muted)" }} dir="auto">
                    {op.subtexto}
                  </small>
                )}
              </span>
              {op.etiquetaExtra && <span className="mono">{op.etiquetaExtra}</span>}
            </li>
          ))}
          {mostrarCrear && onCrear && (
            <li
              id={`${listId}-op-${filtradas.length}`}
              role="option"
              aria-selected={false}
              className={`combobox-opcion ${activa === filtradas.length ? "activa" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onCrear(query.trim());
                setQuery("");
                setAbierto(false);
              }}
            >
              <span className="acciones-fila" style={{ gap: 6 }}>
                <Plus size={14} aria-hidden="true" />
                <span>Crear “{query.trim()}”</span>
              </span>
            </li>
          )}
          {filtradas.length === 0 && !mostrarCrear && (
            <li className="combobox-opcion texto-suave" role="presentation">
              Sin coincidencias
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
