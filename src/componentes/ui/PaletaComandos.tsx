/**
 * Paleta global de comandos (`Ctrl+K`) — sin animación de entrada por ser atajo frecuente.
 *
 * Navega secciones y consulta en una sola llamada `buscar_rapido_global` (productos, clientes,
 * ventas y presupuestos filtrados según permisos del usuario). Al elegir una entidad concreta
 * abre ese registro o aplica el término buscado como filtro inicial de la vista destino sin
 * robar el foco al Drawer que se abre.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, Search } from "lucide-react";
import { formatearCentavosEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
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

interface GrupoPaleta {
  id: string;
  nombre: string;
  items: Array<{ ac: AccionPaleta; idxGlobal: number }>;
}

const SELECTOR_ENFOCABLE_DIALOGO =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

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
  const navegoAEntidadRef = useRef(false);
  const rafFocoRef = useRef<number | null>(null);
  const [query, setQuery] = useState("");
  const [activa, setActiva] = useState(0);
  const [remotos, setRemotos] = useState<AccionPaleta[]>([]);
  const [cargando, setCargando] = useState(false);
  const [errorRemoto, setErrorRemoto] = useState<string | null>(null);

  const cancelarRafFoco = useCallback(() => {
    if (rafFocoRef.current !== null) {
      window.cancelAnimationFrame(rafFocoRef.current);
      rafFocoRef.current = null;
    }
  }, []);

  useEffect(() => {
    return cancelarRafFoco;
  }, [cancelarRafFoco]);

  const abrirEntidad = useCallback(
    (vista: VistaApp, entidad: EntidadPaleta, terminoFiltro: string) => {
      navegoAEntidadRef.current = true;
      // Cerramos primero la paleta para que su salida no compita con el Drawer destino.
      if (ref.current?.open) ref.current.close();
      onCerrar();
      onIrAVista(vista);
      if (onSeleccionarEntidad) {
        onSeleccionarEntidad(entidad);
      } else if (onAplicarFiltro) {
        onAplicarFiltro(vista, terminoFiltro);
      } else {
        window.dispatchEvent(new CustomEvent("mostrador:seleccionar-entidad", { detail: entidad }));
      }
    },
    [onAplicarFiltro, onCerrar, onIrAVista, onSeleccionarEntidad],
  );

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
      cancelarRafFoco();
      navegoAEntidadRef.current = false;
      if (!dlg.open) dlg.showModal();
      setQuery("");
      setActiva(0);
      setRemotos([]);
      setCargando(false);
      setErrorRemoto(null);
    } else {
      if (dlg.open) dlg.close();
      if (navegoAEntidadRef.current) {
        navegoAEntidadRef.current = false;
        cancelarRafFoco();
        // Si al cerrar se abrió un Drawer destino y la restauración de foco volvió al disparador,
        // devolvemos el foco al primer control visible del diálogo destino.
        rafFocoRef.current = window.requestAnimationFrame(() => {
          rafFocoRef.current = null;
          const dialogoDestino = Array.from(
            document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
          ).find((d) => d !== ref.current);
          if (dialogoDestino && !dialogoDestino.contains(document.activeElement)) {
            const primero = dialogoDestino.querySelector<HTMLElement>(SELECTOR_ENFOCABLE_DIALOGO);
            primero?.focus();
          }
        });
      }
    }
  }, [abierta, cancelarRafFoco]);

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
    const termino = query.trim();
    if (!abierta || termino.length < 2) {
      setRemotos([]);
      setCargando(false);
      setErrorRemoto(null);
      return;
    }
    let vigente = true;
    setCargando(true);
    setErrorRemoto(null);
    const t = window.setTimeout(() => {
      void buscarRapidoGlobal(termino, 5)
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
              ejecutar: () =>
                abrirEntidad(
                  "productos",
                  { tipo: "producto", id: p.id, texto: p.nombre },
                  termino,
                ),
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
                abrirEntidad(
                  "clientes",
                  { tipo: "cliente", id: c.id, texto: c.nombre },
                  termino,
                ),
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
                abrirEntidad(
                  "ventas",
                  { tipo: "venta", id: v.id, texto: `Venta #${v.id}` },
                  termino,
                ),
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
                abrirEntidad(
                  "presupuestos",
                  { tipo: "presupuesto", id: pr.id, texto: `Presupuesto #${pr.id}` },
                  termino,
                ),
            });
          }
          setRemotos(items);
          setCargando(false);
          setErrorRemoto(null);
          setActiva(0);
        })
        .catch((err) => {
          if (!vigente) return;
          setRemotos([]);
          setCargando(false);
          setErrorRemoto(extraerMensajeError(err, "No se pudo completar la búsqueda."));
        });
    }, 150);
    return () => {
      vigente = false;
      window.clearTimeout(t);
    };
  }, [abierta, query, abrirEntidad]);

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
          if (ref.current?.open) ref.current.close();
          onCerrar();
          onIrAVista(r.vista);
        },
      }));
    return [...navItems, ...remotos];
  }, [rutas, query, remotos, onIrAVista, onCerrar]);

  const grupos = useMemo<GrupoPaleta[]>(() => {
    const resultado: GrupoPaleta[] = [];
    for (let idxGlobal = 0; idxGlobal < acciones.length; idxGlobal += 1) {
      const ac = acciones[idxGlobal];
      if (!ac) continue;
      const ultimo = resultado[resultado.length - 1];
      if (ultimo && ultimo.nombre === ac.grupo) {
        ultimo.items.push({ ac, idxGlobal });
      } else {
        resultado.push({
          id: `${listId}-grupo-${resultado.length}`,
          nombre: ac.grupo,
          items: [{ ac, idxGlobal }],
        });
      }
    }
    return resultado;
  }, [acciones, listId]);

  const idxActivo = acciones.length === 0 ? -1 : Math.min(activa, acciones.length - 1);

  function onKeyDown(ev: KeyboardEvent<HTMLInputElement>) {
    if (ev.nativeEvent.isComposing) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setActiva((i) => (acciones.length === 0 ? 0 : (i + 1) % acciones.length));
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActiva((i) => (acciones.length === 0 ? 0 : (i - 1 + acciones.length) % acciones.length));
    } else if (ev.key === "Enter") {
      const sel = idxActivo >= 0 ? acciones[idxActivo] : undefined;
      if (sel) {
        ev.preventDefault();
        sel.ejecutar();
      }
    }
  }

  const activaId = idxActivo >= 0 ? `${listId}-op-${idxActivo}` : undefined;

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
      {cargando && (
        <div className="paleta-estado texto-suave" role="status">
          Buscando…
        </div>
      )}
      {errorRemoto && (
        <div className="paleta-estado alerta err" role="alert">
          {errorRemoto}
        </div>
      )}
      <div ref={listRef} id={listId} className="paleta-lista" role="listbox" aria-label="Resultados">
        {grupos.map((g) => (
          <div key={g.id} role="group" aria-labelledby={g.id}>
            <div id={g.id} className="paleta-grupo" role="presentation">
              {g.nombre}
            </div>
            {g.items.map(({ ac, idxGlobal }) => (
              <div
                key={ac.id}
                id={`${listId}-op-${idxGlobal}`}
                role="option"
                aria-selected={idxGlobal === idxActivo}
                tabIndex={-1}
                className={`paleta-item ${idxGlobal === idxActivo ? "activa" : ""}`}
                onMouseEnter={() => setActiva(idxGlobal)}
                onClick={ac.ejecutar}
              >
                <span className="paleta-item-texto">
                  <strong className="paleta-item-titulo" dir="auto">
                    {ac.titulo}
                  </strong>
                  {ac.subtexto && <small className="paleta-item-sub">{ac.subtexto}</small>}
                </span>
                <span className="acciones-fila paleta-item-extra">
                  {ac.extra && <span className="mono">{ac.extra}</span>}
                  <ArrowRight size={14} aria-hidden="true" />
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {!cargando && !errorRemoto && acciones.length === 0 && (
        <p className="paleta-estado texto-suave">Sin resultados para “{query}”.</p>
      )}
    </dialog>
  );
}
