/**
 * Combobox buscable ARIA 1.2 con coincidencia sin tildes, subtexto, flip automático y `+ Crear`.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { Plus, Search, X } from "lucide-react";
import { normalizarTextoBusqueda } from "../../lib/soporte";

export interface OpcionCombobox {
  valor: string;
  etiqueta: string;
  subtexto?: string | undefined;
  etiquetaExtra?: string | undefined;
}

const ALTURA_LISTBOX_ESTIMADA = 248;

function obtenerLimiteVertical(nodo: HTMLElement): { arriba: number; abajo: number } {
  let arriba = 0;
  let abajo = typeof window !== "undefined" ? window.innerHeight : 768;
  let ancestro = nodo.parentElement;

  while (ancestro && ancestro !== document.body && ancestro !== document.documentElement) {
    if (ancestro.tagName === "DIALOG") {
      const r = ancestro.getBoundingClientRect();
      if (r.height > 0) {
        arriba = Math.max(arriba, r.top);
        abajo = Math.min(abajo, r.bottom);
      }
    } else if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const ov = window.getComputedStyle(ancestro).overflowY;
      if (ov === "auto" || ov === "scroll" || ov === "hidden" || ov === "clip") {
        const r = ancestro.getBoundingClientRect();
        if (r.height > 0) {
          arriba = Math.max(arriba, r.top);
          abajo = Math.min(abajo, r.bottom);
        }
      }
    }
    ancestro = ancestro.parentElement;
  }

  return { arriba, abajo };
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
  const [filtrando, setFiltrando] = useState(false);
  const [activa, setActiva] = useState(0);
  const [abrirArriba, setAbrirArriba] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

  const cerrarListbox = useCallback(() => {
    setAbierto(false);
    setFiltrando(false);
    setQuery("");
  }, []);

  const evaluarLado = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const { arriba, abajo } = obtenerLimiteVertical(wrap);
    const espacioAbajo = abajo - rect.bottom;
    const espacioArriba = rect.top - arriba;
    setAbrirArriba(espacioAbajo < ALTURA_LISTBOX_ESTIMADA && espacioArriba > espacioAbajo);
  }, []);

  useEffect(() => {
    if (!abierto) return;
    evaluarLado();
    const onOutside = (ev: MouseEvent) => {
      if (ev.target instanceof Node && !wrapRef.current?.contains(ev.target)) {
        cerrarListbox();
      }
    };
    const onMove = () => evaluarLado();
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, { capture: true });
    };
  }, [abierto, cerrarListbox, evaluarLado]);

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
    const q = filtrando ? normalizarTextoBusqueda(query) : "";
    if (!q) return opciones.slice(0, 60);
    return opciones
      .filter((o) => {
        const hay = normalizarTextoBusqueda(
          `${o.etiqueta} ${o.subtexto ?? ""} ${o.etiquetaExtra ?? ""}`,
        );
        return hay.includes(q);
      })
      .slice(0, 60);
  }, [opciones, query, filtrando]);

  const queryRecortada = query.trim();
  const existeExacta = useMemo(() => {
    const qNorm = normalizarTextoBusqueda(queryRecortada);
    if (!qNorm) return false;
    return opciones.some((o) => normalizarTextoBusqueda(o.etiqueta) === qNorm);
  }, [opciones, queryRecortada]);

  const mostrarCrear = Boolean(onCrear && filtrando && queryRecortada.length >= 2 && !existeExacta);
  const totalItems = filtradas.length + (mostrarCrear ? 1 : 0);

  function elegir(val: string) {
    onChange(val);
    cerrarListbox();
    setActiva(0);
  }

  function ejecutarCrear() {
    if (!onCrear || !queryRecortada) return;
    onCrear(queryRecortada);
    cerrarListbox();
    setActiva(0);
  }

  function manejarBlurContenedor(ev: FocusEvent<HTMLDivElement>) {
    const siguiente = ev.relatedTarget;
    if (siguiente instanceof Node && wrapRef.current?.contains(siguiente)) {
      return;
    }
    cerrarListbox();
  }

  function onKeyDown(ev: KeyboardEvent<HTMLInputElement>) {
    if (ev.nativeEvent.isComposing) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (!abierto) {
        setQuery(seleccionada?.etiqueta ?? "");
        setFiltrando(false);
        setAbierto(true);
        setActiva(0);
        return;
      }
      setActiva((i) => (totalItems === 0 ? 0 : (i + 1) % totalItems));
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!abierto) {
        setQuery(seleccionada?.etiqueta ?? "");
        setFiltrando(false);
        setAbierto(true);
        setActiva(Math.max(0, totalItems - 1));
        return;
      }
      setActiva((i) => (totalItems === 0 ? 0 : (i - 1 + totalItems) % totalItems));
    } else if (ev.key === "Enter" && abierto) {
      ev.preventDefault();
      const op = filtradas[activa];
      if (op) {
        elegir(op.valor);
      } else if (mostrarCrear) {
        ejecutarCrear();
      }
    } else if (ev.key === "Escape") {
      if (abierto) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      cerrarListbox();
    }
  }

  const textoMostrado = abierto ? query : (seleccionada?.etiqueta ?? "");
  const activaSegura = totalItems > 0 ? Math.min(activa, totalItems - 1) : 0;

  return (
    <div
      ref={wrapRef}
      className={etiqueta ? "campo combobox-wrap" : "combobox-wrap"}
      onBlur={manejarBlurContenedor}
    >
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
          aria-activedescendant={
            abierto && totalItems > 0 ? `${listId}-op-${activaSegura}` : undefined
          }
          placeholder={seleccionada ? seleccionada.etiqueta : placeholder || etiquetaVacio}
          value={textoMostrado}
          onFocus={(e) => {
            if (!abierto) {
              setQuery(seleccionada?.etiqueta ?? "");
              setFiltrando(false);
              setAbierto(true);
              setActiva(0);
              if (seleccionada) e.currentTarget.select();
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setFiltrando(true);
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
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => elegir("")}
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {abierto && (
        <ul
          ref={listboxRef}
          id={listId}
          role="listbox"
          data-lado={abrirArriba ? "arriba" : "abajo"}
          className={`combobox-listbox${abrirArriba ? " combobox-listbox-arriba" : ""}`}
        >
          {filtradas.map((op, idx) => (
            <li
              key={op.valor}
              id={`${listId}-op-${idx}`}
              role="option"
              aria-selected={op.valor === valor}
              className={`combobox-opcion ${idx === activaSegura ? "activa" : ""}`}
              onMouseEnter={() => setActiva(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => elegir(op.valor)}
            >
              <span className="combobox-opcion-texto">
                <strong className="combobox-opcion-titulo" dir="auto">
                  {op.etiqueta}
                </strong>
                {op.subtexto && (
                  <small className="combobox-opcion-sub" dir="auto">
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
              className={`combobox-opcion ${activaSegura === filtradas.length ? "activa" : ""}`}
              onMouseEnter={() => setActiva(filtradas.length)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={ejecutarCrear}
            >
              <span className="acciones-fila combobox-crear-contenido">
                <Plus size={14} aria-hidden="true" />
                <span>Crear “{queryRecortada}”</span>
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
