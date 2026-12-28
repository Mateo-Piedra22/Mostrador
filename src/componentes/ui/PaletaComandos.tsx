/**
 * Paleta global de comandos (`Ctrl+K`) — sin animación de entrada por ser atajo frecuente.
 *
 * Navega secciones y consulta en una sola llamada `buscar_rapido_global` (productos, clientes,
 * ventas y presupuestos filtrados según permisos del usuario). Al elegir una entidad concreta
 * abre ese registro o aplica el término buscado como filtro inicial de la vista destino.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Search } from "lucide-react";
import { formatearCentavosEs } from "../../lib/dinero";
import { buscarRapidoGlobal, normalizarTextoBusqueda } from "../../lib/soporte";
import type { VistaApp } from "../../lib/navegacion";
import { useModalAccesible } from "./useModalAccesible";

export interface ItemNavPaleta {
  vista: VistaApp;
  titulo: string;
  grupo: string;
}

export interface EntidadPaleta {
  tipo: "producto" | "cliente" | "venta" | "presupuesto";
  id: number;
  texto: string;
}

interface AccionPaleta {
  id: string;
  grupo: string;
  titulo: string;
  subtexto?: string | undefined;
  extra?: string | undefined;
  ejecutar: () => void;
}

export function PaletaComandos({
  abierta,
  rutas,
  onIrAVista,
  onCerrar,
  onSeleccionarEntidad,
  onAplicarFiltro,
}: {
  abierta: boolean;
  rutas: ItemNavPaleta[];
  onIrAVista: (vista: VistaApp) => void;
  onCerrar: () => void;
  onSeleccionarEntidad?: ((entidad: EntidadPaleta) => void) | undefined;
  onAplicarFiltro?: ((vista: VistaApp, termino: string) => void) | undefined;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [activa, setActiva] = useState(0);
  const [remotos, setRemotos] = useState<AccionPaleta[]>([]);

  useEffect(() => {
    if (!abierta) return;
    const el = listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(listId)}-op-${activa}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [abierta, activa, listId]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierta) {
      if (!dlg.open) dlg.showModal();
      setQuery("");
      setActiva(0);
      setRemotos([]);
    } else if (dlg.open) {
      dlg.close();
    }
  }, [abierta]);

  useEffect(() => {
    const dlg = ref.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto: abierta,
    contenedor: ref,
    focoInicial: 'input[type="search"]',
    alEscape: onCerrar,
  });

  useEffect(() => {
    if (!abierta || query.trim().length < 2) {
      setRemotos([]);
      return;
    }
    let vigente = true;
    const t = window.setTimeout(() => {
      void buscarRapidoGlobal(query, 5)
        .then((res) => {
          if (!vigente) return;
          const abrirEntidad = (vista: VistaApp, entidad: EntidadPaleta) => {
            onIrAVista(vista);
            if (onSeleccionarEntidad) {
              onSeleccionarEntidad(entidad);
            } else if (onAplicarFiltro) {
              onAplicarFiltro(vista, query.trim());
            } else {
              window.dispatchEvent(
                new CustomEvent("mostrador:seleccionar-entidad", { detail: entidad }),
              );
            }
            onCerrar();
          };
          const items: AccionPaleta[] = [];
          for (const p of res.productos) {
            items.push({
              id: `prod-${p.id}`,
              grupo: "Productos",
              titulo: p.nombre,
              subtexto: p.sku,
              extra: formatearCentavosEs(p.precio_centavos),
              ejecutar: () =>
                abrirEntidad("productos", { tipo: "producto", id: p.id, texto: p.nombre }),
            });
          }
          for (const c of res.clientes) {
            items.push({
              id: `cli-${c.id}`,
              grupo: "Clientes",
              titulo: c.nombre,
              subtexto: c.documento || "Sin documento",
              extra: c.saldo_centavos !== 0 ? formatearCentavosEs(c.saldo_centavos) : undefined,
              ejecutar: () =>
                abrirEntidad("clientes", { tipo: "cliente", id: c.id, texto: c.nombre }),
            });
          }
          for (const v of res.ventas) {
            items.push({
              id: `vta-${v.id}`,
              grupo: "Ventas",
              titulo: `Venta #${v.id} · ${v.cliente_nombre}`,
              subtexto: v.fecha,
              extra: formatearCentavosEs(v.total_centavos),
              ejecutar: () =>
                abrirEntidad("ventas", {
                  tipo: "venta",
                  id: v.id,
                  texto: `Venta #${v.id}`,
                }),
            });
          }
          for (const pr of res.presupuestos) {
            items.push({
              id: `pre-${pr.id}`,
              grupo: "Presupuestos",
              titulo: `Presupuesto #${pr.id} · ${pr.cliente_nombre}`,
              subtexto: pr.fecha,
              extra: formatearCentavosEs(pr.total_centavos),
              ejecutar: () =>
                abrirEntidad("presupuestos", {
                  tipo: "presupuesto",
                  id: pr.id,
                  texto: `Presupuesto #${pr.id}`,
                }),
            });
          }
          setRemotos(items);
          setActiva(0);
        })
        .catch(() => {
          if (vigente) setRemotos([]);
        });
    }, 150);
    return () => {
      vigente = false;
      window.clearTimeout(t);
    };
  }, [abierta, query, onIrAVista, onCerrar, onSeleccionarEntidad, onAplicarFiltro]);

  const acciones = useMemo<AccionPaleta[]>(() => {
    const q = normalizarTextoBusqueda(query);
    const navItems: AccionPaleta[] = rutas
      .filter((r) => !q || normalizarTextoBusqueda(`${r.titulo} ${r.grupo}`).includes(q))
      .map((r) => ({
        id: `nav-${r.vista}`,
        grupo: "Ir a",
        titulo: r.titulo,
        subtexto: r.grupo,
        ejecutar: () => {
          onIrAVista(r.vista);
          onCerrar();
        },
      }));
    return [...navItems, ...remotos];
  }, [rutas, query, remotos, onIrAVista, onCerrar]);

  function onKeyDown(ev: KeyboardEvent<HTMLInputElement>) {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setActiva((i) => (acciones.length === 0 ? 0 : (i + 1) % acciones.length));
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActiva((i) => (acciones.length === 0 ? 0 : (i - 1 + acciones.length) % acciones.length));
    } else if (ev.key === "Enter") {
      const sel = acciones[activa];
      if (sel) {
        ev.preventDefault();
        sel.ejecutar();
      }
    }
  }

  const activaId = acciones[activa] ? `${listId}-op-${activa}` : undefined;

  return (
    <dialog
      ref={ref}
      className="modal-paleta"
      aria-label="Ir a o buscar en Mostrador"
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onCerrar();
      }}
    >
      <div className="paleta-input-wrap">
        <Search size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={acciones.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activaId}
          aria-label="Buscar sección, producto, cliente o venta"
          placeholder="Buscar sección, producto, cliente o venta…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiva(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd>Esc</kbd>
      </div>
      <div ref={listRef} id={listId} className="paleta-lista" role="listbox" aria-label="Resultados">
        {acciones.length === 0 ? (
          <p className="texto-suave" style={{ padding: 14 }}>
            Sin resultados para “{query}”.
          </p>
        ) : (
          acciones.map((ac, idx) => {
            const mostrarGrupo = idx === 0 || acciones[idx - 1]?.grupo !== ac.grupo;
            return (
              <div key={ac.id}>
                {mostrarGrupo && (
                  <div className="paleta-grupo" role="presentation">
                    {ac.grupo}
                  </div>
                )}
                <button
                  id={`${listId}-op-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activa}
                  className={`paleta-item ${idx === activa ? "activa" : ""}`}
                  onClick={ac.ejecutar}
                >
                  <span style={{ minWidth: 0 }}>
                    <strong style={{ display: "block" }} dir="auto">
                      {ac.titulo}
                    </strong>
                    {ac.subtexto && (
                      <small style={{ color: "var(--ink-muted)" }}>{ac.subtexto}</small>
                    )}
                  </span>
                  <span className="acciones-fila" style={{ gap: 6 }}>
                    {ac.extra && <span className="mono">{ac.extra}</span>}
                    <ArrowRight size={14} aria-hidden="true" />
                  </span>
                </button>
              </div>
            );
          })
        )}
      </div>
    </dialog>
  );
}
