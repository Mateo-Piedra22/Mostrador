/**
 * Paleta global de comandos (`Ctrl+K`) — sin animación de entrada por ser atajo frecuente.
 *
 * Navega secciones y consulta en una sola llamada `buscar_rapido_global` (productos, clientes,
 * ventas y presupuestos filtrados según permisos del usuario).
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Search } from "lucide-react";
import { formatearCentavosEs } from "../../lib/dinero";
import { buscarRapidoGlobal, normalizarTextoBusqueda } from "../../lib/soporte";
import type { VistaApp } from "../../lib/navegacion";

export interface ItemNavPaleta {
  vista: VistaApp;
  titulo: string;
  grupo: string;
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
}: {
  abierta: boolean;
  rutas: ItemNavPaleta[];
  onIrAVista: (vista: VistaApp) => void;
  onCerrar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activa, setActiva] = useState(0);
  const [remotos, setRemotos] = useState<AccionPaleta[]>([]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierta) {
      if (!dlg.open) dlg.showModal();
      setQuery("");
      setActiva(0);
      setRemotos([]);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (dlg.open) {
      dlg.close();
    }
  }, [abierta]);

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
          const items: AccionPaleta[] = [];
          for (const p of res.productos) {
            items.push({
              id: `prod-${p.id}`,
              grupo: "Productos",
              titulo: p.nombre,
              subtexto: p.sku,
              extra: formatearCentavosEs(p.precio_centavos),
              ejecutar: () => {
                onIrAVista("productos");
                onCerrar();
              },
            });
          }
          for (const c of res.clientes) {
            items.push({
              id: `cli-${c.id}`,
              grupo: "Clientes",
              titulo: c.nombre,
              subtexto: c.documento || "Sin documento",
              extra: c.saldo_centavos !== 0 ? formatearCentavosEs(c.saldo_centavos) : undefined,
              ejecutar: () => {
                onIrAVista("clientes");
                onCerrar();
              },
            });
          }
          for (const v of res.ventas) {
            items.push({
              id: `vta-${v.id}`,
              grupo: "Ventas",
              titulo: `Venta #${v.id} · ${v.cliente_nombre}`,
              subtexto: v.fecha,
              extra: formatearCentavosEs(v.total_centavos),
              ejecutar: () => {
                onIrAVista("ventas");
                onCerrar();
              },
            });
          }
          for (const pr of res.presupuestos) {
            items.push({
              id: `pre-${pr.id}`,
              grupo: "Presupuestos",
              titulo: `Presupuesto #${pr.id} · ${pr.cliente_nombre}`,
              subtexto: pr.fecha,
              extra: formatearCentavosEs(pr.total_centavos),
              ejecutar: () => {
                onIrAVista("presupuestos");
                onCerrar();
              },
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
  }, [abierta, query, onIrAVista, onCerrar]);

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
      <div className="paleta-lista" role="listbox" aria-label="Resultados">
        {acciones.length === 0 ? (
          <p className="texto-suave" style={{ padding: 14 }}>
            Sin resultados para “{query}”.
          </p>
        ) : (
          acciones.map((ac, idx) => (
            <button
              key={ac.id}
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
          ))
        )}
      </div>
    </dialog>
  );
}
