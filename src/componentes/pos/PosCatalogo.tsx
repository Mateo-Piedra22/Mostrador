/**
 * Columna izquierda del POS: buscador `F2`, filtros colapsables, aviso de tope de 500 productos,
 * grilla de tarjetas uniformes y barra horizontal de tickets `En espera` con borrado accesible.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ShoppingCart, Trash2 } from "lucide-react";
import { MiniaturaProducto } from "../catalogo/SelectorImagenProducto";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { Combobox } from "../ui/Combobox";
import { EmptyState } from "../ui/EmptyState";
import { FiltrosColapsables, type FiltroActivoResumen } from "../ui/FiltrosBar";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import { formatearCentavosEs, formatearMilesimasEs } from "../../lib/dinero";
import type { ListaPrecio } from "../../lib/catalogo";
import { truncarMedio } from "../../lib/soporte";
import type { CarritoEspera, LineaCarrito, ProductoPos } from "../../lib/transacciones";
import {
  aplicarListaPrecio,
  LIMITE_CATALOGO_POS,
  type OrdenPos,
  type VistaPos,
} from "./posCalculos";

export interface PosCatalogoProps {
  searchRef: RefObject<HTMLInputElement | null>;
  busqueda: string;
  onBusquedaChange: (valor: string) => void;
  onBuscarSubmit: (ev: FormEvent) => void;
  categoriaFiltroId: string;
  opcionesCategorias: Array<{
    valor: string;
    etiqueta: string;
    etiquetaExtra?: string | undefined;
  }>;
  onCategoriaChange: (catId: string) => void;
  vistaPos: VistaPos;
  onVistaPosChange: (vista: VistaPos) => void;
  ordenPos: OrdenPos;
  onOrdenPosChange: (orden: OrdenPos) => void;
  ocultarSinStock: boolean;
  onOcultarSinStockChange: (valor: boolean) => void;
  soloBajoStock: boolean;
  onSoloBajoStockChange: (valor: boolean) => void;
  combosActivos: boolean;
  soloCombos: boolean;
  onSoloCombosChange: (valor: boolean) => void;
  balanzaActiva: boolean;
  soloPesables: boolean;
  onSoloPesablesChange: (valor: boolean) => void;
  filtrosActivosPos: FiltroActivoResumen[];
  onLimpiarFiltros: () => void;
  totalCatalogoCargado: number;
  productosVisibles: ProductoPos[];
  lineas: LineaCarrito[];
  cantidadEnTicketPorId: Map<number, number>;
  thumbs: Record<string, string>;
  listaActiva: ListaPrecio | null;
  stockRestanteDe: (p: ProductoPos, lineasActuales: LineaCarrito[]) => number | null;
  onAgregarProducto: (p: ProductoPos) => void;
  esperas: CarritoEspera[];
  onRetomarEspera: (esperaId: number) => void;
  onSolicitarBorrarEspera: (espera: CarritoEspera) => void;
}

function calcularAlturaFilaPos(): number {
  if (typeof window === "undefined" || typeof document === "undefined") return 104;
  const root = Number.parseInt(window.getComputedStyle(document.documentElement).fontSize, 10);
  return Math.ceil(3.36 * (Number.isFinite(root) && root > 0 ? root : 15) + 54);
}

export function PosCatalogo({
  searchRef,
  busqueda,
  onBusquedaChange,
  onBuscarSubmit,
  categoriaFiltroId,
  opcionesCategorias,
  onCategoriaChange,
  vistaPos,
  onVistaPosChange,
  ordenPos,
  onOrdenPosChange,
  ocultarSinStock,
  onOcultarSinStockChange,
  soloBajoStock,
  onSoloBajoStockChange,
  combosActivos,
  soloCombos,
  onSoloCombosChange,
  balanzaActiva,
  soloPesables,
  onSoloPesablesChange,
  filtrosActivosPos,
  onLimpiarFiltros,
  totalCatalogoCargado,
  productosVisibles,
  lineas,
  cantidadEnTicketPorId,
  thumbs,
  listaActiva,
  stockRestanteDe,
  onAgregarProducto,
  esperas,
  onRetomarEspera,
  onSolicitarBorrarEspera,
}: PosCatalogoProps) {
  const hayTopeCatalogo = totalCatalogoCargado >= LIMITE_CATALOGO_POS;
  const seccionRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [columnas, setColumnas] = useState(3);
  const [alturaFila, setAlturaFila] = useState(calcularAlturaFilaPos);

  useEffect(() => {
    const seccion = seccionRef.current;
    const objetivo = seccion ?? scrollRef.current;
    if (!objetivo) return;
    const calcular = () => {
      const estilo = seccion ? window.getComputedStyle(seccion) : null;
      const padIzq = estilo ? Number.parseInt(estilo.paddingLeft, 10) || 0 : 0;
      const padDer = estilo ? Number.parseInt(estilo.paddingRight, 10) || 0 : 0;
      const ancho =
        seccion && seccion.clientWidth > 0
          ? seccion.clientWidth - padIzq - padDer
          : scrollRef.current && scrollRef.current.clientWidth > 0
            ? scrollRef.current.clientWidth
            : 640;
      const siguientes = Math.max(1, Math.min(8, Math.floor((ancho + 8) / 184)));
      setColumnas((prev) => (prev === siguientes ? prev : siguientes));
    };
    calcular();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(calcular);
    ro.observe(objetivo);
    return () => ro.disconnect();
  }, []);

  const filas = useMemo(() => {
    const salida: ProductoPos[][] = [];
    for (let i = 0; i < productosVisibles.length; i += columnas) {
      salida.push(productosVisibles.slice(i, i + columnas));
    }
    return salida;
  }, [productosVisibles, columnas]);

  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => {
      const siguiente = calcularAlturaFilaPos();
      setAlturaFila((prev) => (prev === siguiente ? prev : siguiente));
    });
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-texto"],
    });
    return () => obs.disconnect();
  }, []);

  const virtualizer = useVirtualizer({
    count: filas.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => alturaFila,
    overscan: 3,
    getItemKey: (idx) => filas[idx]?.[0]?.id ?? idx,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [alturaFila, columnas, virtualizer]);

  return (
    <section ref={seccionRef} className="pos-izq" aria-label="Catálogo de productos">
      <FiltrosColapsables
        ariaLabel="Filtros del catálogo de venta"
        claveStorage="mostrador_pos_filtros_abiertos"
        abiertoPorDefecto={false}
        filtrosActivos={filtrosActivosPos}
        onLimpiarTodo={onLimpiarFiltros}
        buscador={
          <form onSubmit={onBuscarSubmit} className="pos-search-form">
            <input
              ref={searchRef}
              type="search"
              data-scanner-ok="true"
              autoComplete="off"
              spellCheck={false}
              placeholder="Buscar producto, código o escanear… (F2)"
              aria-label="Buscar producto"
              value={busqueda}
              onChange={(e) => onBusquedaChange(e.target.value)}
              className="pos-search-input"
            />
            <button type="submit" className="btn btn-sm">
              Buscar
            </button>
          </form>
        }
      >
        <div className="campo">
          <label htmlFor="pos-filtro-cat">Categoría</label>
          <Combobox
            id="pos-filtro-cat"
            opciones={opcionesCategorias}
            valor={categoriaFiltroId}
            placeholder="Todas las categorías"
            onChange={onCategoriaChange}
          />
        </div>
        <div className="campo">
          <span>Vista rápida</span>
          <SegmentedControl
            ariaLabel="Vista de productos"
            valor={vistaPos}
            onChange={onVistaPosChange}
            opciones={[
              { valor: "todos", etiqueta: "Todos" },
              { valor: "favoritos", etiqueta: "Favoritos" },
            ]}
          />
        </div>
        <Select
          id="pos-filtro-orden"
          etiqueta="Ordenar por"
          value={ordenPos}
          onChange={(e) => onOrdenPosChange(e.target.value as OrdenPos)}
          opciones={[
            { valor: "favoritos", etiqueta: "Favoritos primero" },
            { valor: "nombre", etiqueta: "Nombre (A–Z)" },
            { valor: "precio_asc", etiqueta: "Menor precio" },
            { valor: "precio_desc", etiqueta: "Mayor precio" },
            { valor: "stock_desc", etiqueta: "Mayor stock" },
          ]}
        />
        <Switch
          etiqueta="Ocultar sin stock"
          activo={ocultarSinStock}
          onChange={onOcultarSinStockChange}
        />
        <Switch
          etiqueta="Solo bajo stock"
          activo={soloBajoStock}
          onChange={onSoloBajoStockChange}
        />
        {combosActivos && (
          <Switch
            etiqueta="Solo combos"
            activo={soloCombos}
            onChange={onSoloCombosChange}
          />
        )}
        {balanzaActiva && (
          <Switch
            etiqueta="Solo pesables"
            activo={soloPesables}
            onChange={onSoloPesablesChange}
          />
        )}
      </FiltrosColapsables>

      <div className="pos-productos-scroll" ref={scrollRef}>
        {hayTopeCatalogo && (
          <AvisoEnLinea tono="info" className="pos-tope-catalogo-aviso">
            Mostrando los primeros {LIMITE_CATALOGO_POS} productos. Buscá por nombre, SKU o código
            (F2), o filtrá por categoría para encontrar el resto.
          </AvisoEnLinea>
        )}

        {productosVisibles.length === 0 ? (
          <EmptyState
            icono={<ShoppingCart size={26} />}
            titulo="No hay productos para este filtro"
            descripcion="Probá cambiando la búsqueda o limpiando los filtros."
            accion={
              filtrosActivosPos.length > 0 ? (
                <button type="button" className="btn btn-sm" onClick={onLimpiarFiltros}>
                  Limpiar filtros
                </button>
              ) : undefined
            }
          />
        ) : (
          (() => {
            const vItems = virtualizer.getVirtualItems();
            const visibles =
              vItems.length > 0
                ? vItems
                : filas.slice(0, 8).map((_f, index) => ({
                    index,
                    start: index * alturaFila,
                    size: alturaFila,
                    key: filas[index]?.[0]?.id ?? index,
                  }));
            const totalSize =
              vItems.length > 0 ? virtualizer.getTotalSize() : filas.length * alturaFila;
            return (
              <div
                className="pos-virtual-lienzo"
                style={{ height: `${totalSize}px` }}
              >
                {visibles.map((vr) => {
                  const fila = filas[vr.index];
                  if (!fila) return null;
                  return (
                    <div
                      key={String(vr.key)}
                      data-index={vr.index}
                      className="pos-virtual-fila"
                      style={{
                        height: `${alturaFila}px`,
                        transform: `translateY(${vr.start}px)`,
                      }}
                    >
                      <div
                        className="pos-productos-grid"
                        data-columnas={columnas}
                        style={{ gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))` }}
                      >
                        {fila.map((p) => {
                          const restante = stockRestanteDe(p, lineas);
                          const sinStockInicial =
                            !p.permitir_stock_negativo &&
                            p.controla_stock &&
                            !p.es_combo &&
                            p.stock_milli <= 0;
                          const agotadoEnTicket =
                            !sinStockInicial && restante !== null && restante <= 0;
                          const bloqueado = sinStockInicial || agotadoEnTicket;
                          const umbralBajo = p.stock_min_milli ?? 0;
                          const stockBajo =
                            !sinStockInicial &&
                            !agotadoEnTicket &&
                            p.controla_stock &&
                            !p.es_combo &&
                            umbralBajo > 0 &&
                            (restante ?? p.stock_milli) <= umbralBajo;
                          const enTicket = cantidadEnTicketPorId.get(p.id) ?? 0;

                          return (
                            <button
                              key={p.id}
                              type="button"
                              className="pos-prod-card"
                              disabled={bloqueado}
                              aria-disabled={bloqueado}
                              title={
                                sinStockInicial
                                  ? `${p.nombre}: sin stock disponible.`
                                  : agotadoEnTicket
                                    ? `${p.nombre}: ya agregaste todo el stock disponible (${formatearMilesimasEs(p.stock_milli)} ${p.unidad}).`
                                    : p.nombre
                              }
                              onClick={() => onAgregarProducto(p)}
                            >
                              <MiniaturaProducto
                                src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                                alt={p.imagen_alt || p.nombre}
                                nombre={p.nombre}
                                tamano={36}
                              />
                              <div className="pos-prod-body">
                                <div className="pos-prod-nombre" dir="auto" title={p.nombre}>
                                  {p.nombre}
                                </div>
                                <div className="pos-prod-meta mono" title={p.sku}>
                                  {truncarMedio(p.sku, 10)}
                                  {p.controla_stock && !p.es_combo && !sinStockInicial
                                    ? ` · ${formatearMilesimasEs(Math.max(0, restante ?? p.stock_milli))} ${p.unidad}`
                                    : ""}
                                </div>
                                <div className="pos-prod-pie">
                                  <strong className="mono pos-prod-precio">
                                    {formatearCentavosEs(
                                      aplicarListaPrecio(p.precio_centavos, listaActiva),
                                    )}
                                  </strong>
                                  {sinStockInicial ? (
                                    <span className="pos-stk-pill err">Sin stock</span>
                                  ) : agotadoEnTicket ? (
                                    <span className="pos-stk-pill warn">
                                      Tope {formatearMilesimasEs(enTicket)}
                                    </span>
                                  ) : stockBajo ? (
                                    <span className="pos-stk-pill warn">Bajo</span>
                                  ) : null}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
      </div>

      {esperas.length > 0 && (
        <div className="pos-esperas-bar" aria-label="Tickets en espera">
          <BadgeEstado tono="warn" className="pos-esperas-badge">
            En espera ({esperas.length})
          </BadgeEstado>
          <div className="pos-esperas-lista">
            {esperas.map((es) => (
              <div key={es.id} className="pos-espera-chip">
                <button
                  type="button"
                  className="btn btn-sm pos-espera-retomar"
                  onClick={() => onRetomarEspera(es.id)}
                >
                  {es.etiqueta} ({es.estado.lineas.length})
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon pos-espera-borrar"
                  aria-label={`Descartar espera ${es.etiqueta}`}
                  title={`Descartar ${es.etiqueta}`}
                  onClick={() => onSolicitarBorrarEspera(es)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
