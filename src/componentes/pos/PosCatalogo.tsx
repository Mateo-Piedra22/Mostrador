/**
 * Columna izquierda del POS: buscador `F2`, filtros colapsables, aviso de tope de 500 productos,
 * grilla de tarjetas uniformes y barra horizontal de tickets `En espera` con borrado accesible.
 */

import type { FormEvent, RefObject } from "react";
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

  return (
    <section className="pos-izq" aria-label="Catálogo de productos">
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

      <div className="pos-productos-scroll">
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
          <div className="pos-productos-grid">
            {productosVisibles.map((p) => {
              const restante = stockRestanteDe(p, lineas);
              const sinStockInicial =
                !p.permitir_stock_negativo &&
                p.controla_stock &&
                !p.es_combo &&
                p.stock_milli <= 0;
              const agotadoEnTicket = !sinStockInicial && restante !== null && restante <= 0;
              const bloqueado = sinStockInicial || agotadoEnTicket;
              const umbralBajo =
                p.stock_min_milli && p.stock_min_milli > 0 ? p.stock_min_milli : 5000;
              const stockBajo =
                !sinStockInicial &&
                !agotadoEnTicket &&
                p.controla_stock &&
                !p.es_combo &&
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
                        {formatearCentavosEs(aplicarListaPrecio(p.precio_centavos, listaActiva))}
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
