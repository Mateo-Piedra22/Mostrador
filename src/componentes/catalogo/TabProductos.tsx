/**
 * Pestaña de listado virtualizado de productos, filtros colapsables, paginación y Kardex reciente.
 */

import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Pencil, Plus, Power, RefreshCw, Search, Sparkles } from "lucide-react";
import { MiniaturaProducto } from "./SelectorImagenProducto";
import { tokenCategoria } from "./TabAuxiliares";
import { Combobox } from "../ui/Combobox";
import { FiltrosColapsables, type FiltroActivoResumen } from "../ui/FiltrosBar";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import { TablaDatos } from "../ui/TablaDatos";
import type { Categoria, MovimientoStockItem, ProductoCatalogo } from "../../lib/catalogo";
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
  kardex,
  thumbs,
  puedeEditar,
  editId,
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
  kardex: MovimientoStockItem[];
  thumbs: Record<string, string>;
  puedeEditar: boolean;
  editId: number | null;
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
    categorias.map((c) => [c.nombre, tokenCategoria(c.color)]),
  );

  return (
    <div className="form-stack">
      <section className="card form-stack">
        <div className="card-head">
          <h2>Listado de productos ({formatearEnteroEs(totalProductos)})</h2>
          {puedeEditar && (
            <div className="acciones-fila" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={onCompletarSkus}>
                <Sparkles size={14} aria-hidden="true" />
                <span>Completar SKUs</span>
              </button>
              <button type="button" className="btn btn-primario btn-sm" onClick={onNuevoProducto}>
                <Plus size={15} aria-hidden="true" />
                <span>Nuevo producto</span>
              </button>
            </div>
          )}
        </div>

        <FiltrosColapsables
          ariaLabel="Filtros del catálogo"
          claveStorage="mostrador_catalogo_filtros"
          filtrosActivos={filtrosActivos}
          onLimpiarTodo={onLimpiarFiltros}
          buscador={
            <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
              <Search size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
              <input
                type="search"
                aria-label="Buscar producto por SKU, nombre o código"
                placeholder="Buscar SKU, nombre o código…"
                value={busqueda}
                onChange={(e) => {
                  onChangeBusqueda(e.target.value);
                  onChangeOffset(0);
                }}
                style={{ flex: 1, minWidth: 0 }}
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

        <div
          ref={listaScrollRef}
          className="lista-virtual-contenedor"
          style={{ containerType: "inline-size" }}
          tabIndex={0}
          role="region"
          aria-label="Listado virtualizado de productos"
        >
          <div role="table" aria-label="Tabla de productos" style={{ width: "100%" }}>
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
                <span role="columnheader" style={{ textAlign: "right" }}>
                  Precio
                </span>
                <span
                  role="columnheader"
                  style={{ textAlign: "right" }}
                  className="virtual-col-desktop"
                >
                  Stock
                </span>
                {puedeEditar && <span role="columnheader">Acciones</span>}
              </div>
            </div>
            {productos.length === 0 ? (
              <div role="rowgroup">
                <div role="row">
                  <div role="cell" className="texto-suave" style={{ padding: 14 }}>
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
                          <div
                            role="cell"
                            dir="auto"
                            className="acciones-fila"
                            style={{ gap: 8, flexWrap: "nowrap", minWidth: 0 }}
                          >
                            <MiniaturaProducto
                              src={p.imagen_hash ? thumbs[p.imagen_hash] : undefined}
                              alt={p.imagen_alt || p.nombre}
                              nombre={p.nombre}
                              tamano={32}
                            />
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                minWidth: 0,
                              }}
                              title={p.nombre}
                            >
                              {p.nombre}
                              {!p.activo && (
                                <>
                                  {" "}
                                  <span className="chip warn">Inactivo</span>
                                </>
                              )}
                            </span>
                          </div>
                          <span
                            role="cell"
                            className="virtual-col-desktop acciones-fila"
                            style={{ gap: 6, flexWrap: "nowrap", minWidth: 0 }}
                          >
                            {p.categoria_nombre && (
                              <span
                                aria-hidden="true"
                                style={{
                                  display: "inline-block",
                                  width: 10,
                                  height: 10,
                                  borderRadius: "var(--radius-full)",
                                  border: "1px solid var(--line-strong)",
                                  backgroundColor: categoriaColorPorNombre.get(p.categoria_nombre),
                                  flexShrink: 0,
                                }}
                              />
                            )}
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                minWidth: 0,
                              }}
                            >
                              {p.categoria_nombre || "—"}
                            </span>
                          </span>
                          <span role="cell" className="mono virtual-col-desktop">
                            {formatearBpsEs(p.alicuota_iva_bps, 1)}
                          </span>
                          <strong role="cell" className="mono" style={{ textAlign: "right" }}>
                            {formatearCentavosEs(p.precio_centavos)}
                          </strong>
                          <span
                            role="cell"
                            className="mono virtual-col-desktop"
                            style={{ textAlign: "right" }}
                          >
                            {formatearMilesimasEs(p.stock_milli)} {p.unidad_codigo}
                          </span>
                          {puedeEditar && (
                            <div
                              role="cell"
                              className="acciones-fila"
                              style={{ gap: 4, flexWrap: "nowrap" }}
                            >
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`Editar ${p.nombre}`}
                                onClick={() => onEditarProducto(p.id)}
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                aria-label={`${p.activo ? "Pausar" : "Activar"} ${p.nombre}`}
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
          <div className="acciones-fila" style={{ marginTop: 10 }}>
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
      </section>

      <section className="card form-stack">
        <h2>Kardex reciente {editId ? `(Producto #${editId})` : "(Global)"}</h2>
        <TablaDatos
          ariaLabel="Kardex reciente"
          filas={kardex}
          obtenerClave={(k) => k.id}
          vacio="Sin movimientos de stock registrados."
          columnas={[
            { clave: "fecha", titulo: "Fecha", render: (k) => <span className="mono">{k.fecha}</span> },
            { clave: "sku", titulo: "SKU", render: (k) => <span className="mono">{k.sku}</span> },
            { clave: "tipo", titulo: "Tipo", render: (k) => k.tipo },
            {
              clave: "delta",
              titulo: "Delta",
              alineacion: "right",
              render: (k) => <span className="mono">{formatearMilesimasEs(k.delta_milli)}</span>,
            },
            {
              clave: "resultante",
              titulo: "Resultante",
              alineacion: "right",
              render: (k) => (
                <span className="mono">{formatearMilesimasEs(k.stock_resultante_milli)}</span>
              ),
            },
            { clave: "motivo", titulo: "Motivo", render: (k) => k.motivo },
          ]}
        />
      </section>
    </div>
  );
}
