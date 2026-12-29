/**
 * Pestaña de listado virtualizado de productos, filtros colapsables, paginación y Kardex reciente.
 */

import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Pencil, Plus, Power, RefreshCw, Search, Sparkles } from "lucide-react";
import { MiniaturaProducto } from "./SelectorImagenProducto";
import { claveColorCategoria } from "./TabAuxiliares";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { Combobox } from "../ui/Combobox";
import { FiltrosColapsables, type FiltroActivoResumen } from "../ui/FiltrosBar";
import { SeccionCard } from "../ui/SeccionCard";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import type { Categoria, ProductoCatalogo } from "../../lib/catalogo";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearEnteroEs,
  formatearMilesimasEs,
} from "../../lib/dinero";
import { truncarMedio } from "../../lib/soporte";

export const LIMITE_PAGINA_CATALOGO = 250;

export function TabProductos({
  productos,
  totalProductos,
  categorias,
  thumbs,
  puedeEditar,
  busqueda,
  catFiltroId,
  estadoFiltro,
  tipoFiltro,
  soloBajoStock,
  soloSinStock,
  offset,
  onChangeBusqueda,
  onChangeCatFiltro,
  onChangeEstadoFiltro,
  onChangeTipoFiltro,
  onChangeSoloBajoStock,
  onChangeSoloSinStock,
  onLimpiarFiltros,
  onChangeOffset,
  onRefrescar,
  onCompletarSkus,
  onNuevoProducto,
  onEditarProducto,
  onToggleActivo,
}: {
  productos: ProductoCatalogo[];
  totalProductos: number;
  categorias: Categoria[];
  thumbs: Record<string, string>;
  puedeEditar: boolean;
  busqueda: string;
  catFiltroId: string;
  estadoFiltro: "todos" | "activos" | "inactivos";
  tipoFiltro: "todos" | "simple" | "combo" | "pesable";
  soloBajoStock: boolean;
  soloSinStock: boolean;
  offset: number;
  onChangeBusqueda: (v: string) => void;
  onChangeCatFiltro: (v: string) => void;
  onChangeEstadoFiltro: (v: "todos" | "activos" | "inactivos") => void;
  onChangeTipoFiltro: (v: "todos" | "simple" | "combo" | "pesable") => void;
  onChangeSoloBajoStock: (v: boolean) => void;
  onChangeSoloSinStock: (v: boolean) => void;
  onLimpiarFiltros: () => void;
  onChangeOffset: (v: number) => void;
  onRefrescar: () => void;
  onCompletarSkus: () => void;
  onNuevoProducto: () => void;
  onEditarProducto: (id: number) => void;
  onToggleActivo: (p: ProductoCatalogo) => void;
}) {
  const listaScrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: productos.length,
    getScrollElement: () => listaScrollRef.current,
    estimateSize: () => 56,
    overscan: 6,
    getItemKey: (idx) => productos[idx]?.id ?? idx,
  });

  const filtrosActivos: FiltroActivoResumen[] = [];
  if (catFiltroId) {
    const cat = categorias.find((c) => String(c.id) === catFiltroId);
    filtrosActivos.push({
      clave: "cat",
      etiqueta: cat ? cat.nombre : "Categoría",
      onQuitar: () => {
        onChangeCatFiltro("");
        onChangeOffset(0);
      },
    });
  }
  if (estadoFiltro !== "activos") {
    filtrosActivos.push({
      clave: "est",
      etiqueta: estadoFiltro === "inactivos" ? "Inactivos" : "Activos e inactivos",
      onQuitar: () => {
        onChangeEstadoFiltro("activos");
        onChangeOffset(0);
      },
    });
  }
  if (tipoFiltro !== "todos") {
    filtrosActivos.push({
      clave: "tipo",
      etiqueta:
        tipoFiltro === "combo" ? "Combos" : tipoFiltro === "pesable" ? "Pesables" : "Simples",
      onQuitar: () => onChangeTipoFiltro("todos"),
    });
  }
  if (soloBajoStock) {
    filtrosActivos.push({
      clave: "bajo",
      etiqueta: "Bajo stock",
      onQuitar: () => {
        onChangeSoloBajoStock(false);
        onChangeOffset(0);
      },
    });
  }
  if (soloSinStock) {
    filtrosActivos.push({
      clave: "sin_stock",
      etiqueta: "Sin stock",
      onQuitar: () => onChangeSoloSinStock(false),
    });
  }

  const categoriaColorPorNombre = new Map(
    categorias.map((c) => [c.nombre, claveColorCategoria(c.color)]),
  );
  const usaFiltroLocalPagina =
    estadoFiltro === "inactivos" || soloSinStock || tipoFiltro !== "todos";
  const mostrarAvisoPaginacionLocal =
    usaFiltroLocalPagina && totalProductos > LIMITE_PAGINA_CATALOGO;

  return (
    <SeccionCard
      titulo={`Listado de productos (${formatearEnteroEs(totalProductos)})`}
      acciones={
        puedeEditar ? (
          <div className="acciones-fila">
            <button type="button" className="btn btn-sm" onClick={onCompletarSkus}>
              <Sparkles size={14} aria-hidden="true" />
              <span>Completar SKUs</span>
            </button>
            <button type="button" className="btn btn-primario btn-sm" onClick={onNuevoProducto}>
              <Plus size={15} aria-hidden="true" />
              <span>Nuevo producto</span>
            </button>
          </div>
        ) : undefined
      }
    >
      <FiltrosColapsables
        ariaLabel="Filtros del catálogo"
        claveStorage="mostrador_catalogo_filtros"
        filtrosActivos={filtrosActivos}
        onLimpiarTodo={onLimpiarFiltros}
        buscador={
          <div className="virtual-celda-flex campo-grow">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              className="campo-grow"
              aria-label="Buscar producto por SKU, nombre o código"
              placeholder="Buscar SKU, nombre o código…"
              value={busqueda}
              onChange={(e) => {
                onChangeBusqueda(e.target.value);
                onChangeOffset(0);
              }}
            />
          </div>
        }
        accionesDerecha={
          <button type="button" className="btn btn-sm" onClick={onRefrescar}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>Refrescar</span>
          </button>
        }
      >
        <Combobox
          id="cat-filtro-cat"
          etiqueta="Categoría"
          opciones={[
            { valor: "", etiqueta: "Todas las categorías" },
            ...categorias.map((c) => ({ valor: String(c.id), etiqueta: c.nombre })),
          ]}
          valor={catFiltroId}
          placeholder="Todas las categorías"
          onChange={(val) => {
            onChangeCatFiltro(val);
            onChangeOffset(0);
          }}
        />
        <Select
          id="cat-filtro-estado"
          etiqueta="Estado"
          value={estadoFiltro}
          onChange={(e) => {
            onChangeEstadoFiltro(e.target.value as "todos" | "activos" | "inactivos");
            onChangeOffset(0);
          }}
          opciones={[
            { valor: "activos", etiqueta: "Solo activos" },
            { valor: "todos", etiqueta: "Activos e inactivos" },
            { valor: "inactivos", etiqueta: "Solo inactivos" },
          ]}
        />
        <Select
          id="cat-filtro-tipo"
          etiqueta="Tipo de producto"
          value={tipoFiltro}
          onChange={(e) =>
            onChangeTipoFiltro(e.target.value as "todos" | "simple" | "combo" | "pesable")
          }
          opciones={[
            { valor: "todos", etiqueta: "Todos" },
            { valor: "simple", etiqueta: "Simples" },
            { valor: "combo", etiqueta: "Combos" },
            { valor: "pesable", etiqueta: "Pesables" },
          ]}
        />
        <Switch
          etiqueta="Solo bajo stock"
          activo={soloBajoStock}
          onChange={(v) => {
            onChangeSoloBajoStock(v);
            onChangeOffset(0);
          }}
        />
        <Switch etiqueta="Solo sin stock" activo={soloSinStock} onChange={onChangeSoloSinStock} />
      </FiltrosColapsables>

      {mostrarAvisoPaginacionLocal && (
        <AvisoEnLinea tono="info">
          Los filtros de estado <strong>inactivos</strong>, <strong>sin stock</strong> y{" "}
          <strong>tipo</strong> se aplican solo sobre la página visible (
          {formatearEnteroEs(offset + 1)}–
          {formatearEnteroEs(Math.min(offset + LIMITE_PAGINA_CATALOGO, totalProductos))} de{" "}
          {formatearEnteroEs(totalProductos)}). Usá Anterior/Siguiente para revisar otras páginas.
        </AvisoEnLinea>
      )}

      <div
        ref={listaScrollRef}
        className="lista-virtual-contenedor"
        tabIndex={0}
        role="region"
        aria-label="Listado virtualizado de productos"
      >
        <div role="table" aria-label="Tabla de productos">
          <div role="rowgroup">
            <div
              className={`virtual-fila-grid virtual-fila-head ${puedeEditar ? "" : "sin-acciones"}`}
              role="row"
            >
              <span role="columnheader">SKU</span>
              <span role="columnheader">Producto</span>
              <span role="columnheader" className="virtual-col-desktop">
                Categoría
              </span>
              <span role="columnheader" className="virtual-col-desktop">
                IVA
              </span>
              <span role="columnheader" className="virtual-celda-num">
                Precio
              </span>
              <span role="columnheader" className="virtual-celda-num virtual-col-desktop">
                Stock
              </span>
              {puedeEditar && (
                <span role="columnheader" className="virtual-celda-num">
                  Acciones
                </span>
              )}
            </div>
          </div>
          {productos.length === 0 ? (
            <div role="rowgroup">
              <div role="row">
                <div role="cell" className="texto-suave virtual-estado-vacio">
                  Sin productos para mostrar.
                </div>
              </div>
            </div>
          ) : (
            (() => {
              const vItems = virtualizer.getVirtualItems();
              const filas =
                vItems.length > 0
                  ? vItems
                  : productos.slice(0, 40).map((_p, index) => ({
                      index,
                      start: index * 56,
                      size: 56,
                      key: productos[index]?.id ?? index,
                    }));
              const totalSize =
                vItems.length > 0 ? virtualizer.getTotalSize() : filas.length * 56;
              return (
                <div
                  role="rowgroup"
                  style={{ height: `${totalSize}px`, width: "100%", position: "relative" }}
                >
                  {filas.map((vr) => {
                    const p = productos[vr.index];
                    if (!p) return null;
                    return (
                      <div
                        key={String(vr.key)}
                        data-index={vr.index}
                        role="row"
                        className={`virtual-fila-grid ${puedeEditar ? "" : "sin-acciones"}`}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: `${vr.size}px`,
                          transform: `translateY(${vr.start}px)`,
                        }}
                      >
                        <span role="cell" className="mono sku-wrap" title={p.sku}>
                          {truncarMedio(p.sku, 14)}
                        </span>
                        <div role="cell" dir="auto" className="virtual-celda-flex">
                          <MiniaturaProducto
                            src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                            alt={p.imagen_alt || p.nombre}
                            nombre={p.nombre}
                            tamano={32}
                          />
                          <span className="virtual-celda-trunc" title={p.nombre}>
                            {p.nombre}
                            {!p.activo && (
                              <>
                                {" "}
                                <BadgeEstado tono="warn">Inactivo</BadgeEstado>
                              </>
                            )}
                          </span>
                        </div>
                        <span role="cell" className="virtual-col-desktop virtual-celda-flex">
                          {p.categoria_nombre && (
                            <span
                              aria-hidden="true"
                              className="cat-swatch"
                              data-cat-color={
                                categoriaColorPorNombre.get(p.categoria_nombre) ?? "cat-1"
                              }
                            />
                          )}
                          <span className="virtual-celda-trunc">
                            {p.categoria_nombre || "—"}
                          </span>
                        </span>
                        <span role="cell" className="mono virtual-col-desktop">
                          {formatearBpsEs(p.alicuota_iva_bps, 1)}
                        </span>
                        <strong role="cell" className="virtual-celda-num">
                          {formatearCentavosEs(p.precio_centavos)}
                        </strong>
                        <span role="cell" className="virtual-celda-num virtual-col-desktop">
                          {formatearMilesimasEs(p.stock_milli)} {p.unidad_codigo}
                        </span>
                        {puedeEditar && (
                          <div role="cell" className="virtual-celda-acciones">
                            <button
                              type="button"
                              className="btn btn-sm btn-icon"
                              aria-label={`Editar ${p.nombre}`}
                              title={`Editar ${p.nombre}`}
                              onClick={() => onEditarProducto(p.id)}
                            >
                              <Pencil size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-icon"
                              aria-label={`${p.activo ? "Pausar" : "Activar"} ${p.nombre}`}
                              title={`${p.activo ? "Pausar" : "Activar"} ${p.nombre}`}
                              onClick={() => onToggleActivo(p)}
                            >
                              <Power size={13} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>
      </div>

      {totalProductos > LIMITE_PAGINA_CATALOGO && (
        <div className="acciones-fila">
          <button
            type="button"
            className="btn btn-sm"
            disabled={offset === 0}
            onClick={() => onChangeOffset(Math.max(0, offset - LIMITE_PAGINA_CATALOGO))}
          >
            Anterior
          </button>
          <span className="texto-suave mono">
            {formatearEnteroEs(offset + 1)}–
            {formatearEnteroEs(Math.min(offset + productos.length, totalProductos))} de{" "}
            {formatearEnteroEs(totalProductos)}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={offset + LIMITE_PAGINA_CATALOGO >= totalProductos}
            onClick={() => onChangeOffset(offset + LIMITE_PAGINA_CATALOGO)}
          >
            Siguiente
          </button>
        </div>
      )}
    </SeccionCard>
  );
}
