import type { DrawerProductoModelo } from "./useDrawerProducto";
import { Plus, Save, Sparkles, Trash2 } from "lucide-react";

import { AvisoEnLinea } from "../ui/AvisoEnLinea";

import { Combobox } from "../ui/Combobox";

import { Drawer } from "../ui/Drawer";

import { Switch } from "../ui/Switch";

import { TabPanel, Tabs, obtenerIdPanelTab, obtenerIdTab } from "../ui/Tabs";

import { MiniaturaProducto, SelectorImagenProducto } from "./SelectorImagenProducto";

import { notificar } from "../../lib/avisos";

import { eliminarImagenProducto, eliminarImagenVariante, guardarImagenProducto, guardarImagenVariante, guardarSerieProducto, obtenerImagenDataUrl } from "../../lib/catalogo";

import { formatearCentavosEs, formatearMilesimasEs, parsearCentavosEs, parsearEnteroNoNegativo, parsearMilesimas } from "../../lib/dinero";

import { extraerMensajeError } from "../../lib/ipc";

type TabDrawerProducto = "general" | "precios" | "variantes" | "lotes" | "imagen";

const MIMES_IMAGEN_PERMITIDOS = new Set(["image/png", "image/jpeg", "image/webp"]);

const MAX_BYTES_IMAGEN_VARIANTE = 10 * 1024 * 1024;

function formatearAtributosVariante(attrJson: string): string {
  try {
    const obj = JSON.parse(attrJson) as unknown;
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const rec = obj as Record<string, unknown>;
      if (typeof rec["etiqueta"] === "string" && rec["etiqueta"].trim()) {
        return rec["etiqueta"].trim();
      }
      const partes = Object.entries(rec)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
        .map(([k, v]) => `${k}: ${String(v)}`);
      if (partes.length > 0) return partes.join(" / ");
    }
  } catch {
    // Si no es JSON válido, devolver texto plano legible.
  }
  return attrJson || "Sin atributos";
}

export function DrawerProductoVista({ modelo }: { modelo: DrawerProductoModelo }) {
  const { tab, setTab, errorForm, setErrorForm, guardando, sku, setSku, nombre, setNombre, marca, setMarca, varianteTxt, setVarianteTxt, ubicacion, setUbicacion, catId, setCatId, provId, setProvId, unidadId, setUnidadId, ivaId, setIvaId, esPesable, setEsPesable, favorito, setFavorito, activo, setActivo, costoPesos, setCostoPesos, precioPesos, setPrecioPesos, stockInicial, setStockInicial, stockMin, setStockMin, stockObj, setStockObj, controlaStock, setControlaStock, ajusteDelta, setAjusteDelta, ajusteMotivo, setAjusteMotivo, codigos, setCodigos, nuevoCodigo, setNuevoCodigo, nuevoBulto, setNuevoBulto, variantes, setVariantes, nuevaVarAttr, setNuevaVarAttr, nuevaVarSku, setNuevaVarSku, nuevaVarExtra, setNuevaVarExtra, lotes, setLotes, nuevoLoteCod, setNuevoLoteCod, nuevoLoteVence, setNuevoLoteVence, nuevoLoteCant, setNuevoLoteCant, series, setSeries, nuevaSerie, setNuevaSerie, nuevaGarantiaDias, setNuevaGarantiaDias, esCombo, setEsCombo, comboComponentes, setComboComponentes, comboEtiquetas, compBusq, setCompBusq, compOpciones, compSelId, setCompSelId, compCant, setCompCant, imgDataUrl, setImgDataUrl, imgAlt, setImgAlt, subiendoImg, setSubiendoImg, manejarSugerirSku, agregarCodigoLista, agregarComponenteCombo, manejarAjusteStock, manejarGuardar, baseIdTabs, abierto, editId, categorias, proveedores, unidades, alicuotas, puedeVerCosto, variantesActivas, lotesActivos, seriesActivas, thumbs, onActualizarThumb, onQuitarImagenPendiente, onGuardado, onCerrar } = modelo;
  return (
    <Drawer
      abierto={abierto}
      titulo={editId ? `Editar producto #${editId}` : "Nuevo producto"}
      lado="derecha"
      ancho="amplio"
      onCerrar={onCerrar}
    >
      <form className="form-stack" onSubmit={(e) => void manejarGuardar(e)} noValidate>
        {errorForm && (
          <AvisoEnLinea tono="err" descartable onDescartar={() => setErrorForm(null)}>
            {errorForm}
          </AvisoEnLinea>
        )}

        <Tabs<TabDrawerProducto>
          baseId={baseIdTabs}
          conPanel
          ariaLabel="Secciones del formulario de producto"
          activa={tab}
          onChange={setTab}
          tabs={[
            { id: "general", etiqueta: "General" },
            { id: "precios", etiqueta: "Precios y stock" },
            { id: "variantes", etiqueta: "Variantes y códigos" },
            { id: "lotes", etiqueta: "Lotes y combos" },
            { id: "imagen", etiqueta: "Imagen" },
          ]}
        />

        <TabPanel
          id={obtenerIdPanelTab(baseIdTabs, "general")}
          labelledBy={obtenerIdTab(baseIdTabs, "general")}
          oculto={tab !== "general"}
        >
          <div className="form-stack">
            <div className="form-grid-2">
              <div className="campo">
                <label htmlFor="cat-prod-sku">SKU</label>
                <div className="input-con-boton">
                  <input
                    id="cat-prod-sku"
                    type="text"
                    placeholder="ART-0001"
                    spellCheck={false}
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void manejarSugerirSku()}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    <span>Sugerir</span>
                  </button>
                </div>
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-nom">Nombre</label>
                <input
                  id="cat-prod-nom"
                  type="text"
                  placeholder="Nombre del artículo"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-marca">Marca</label>
                <input
                  id="cat-prod-marca"
                  type="text"
                  placeholder="Ej. Playadito, Arcor…"
                  value={marca}
                  onChange={(e) => setMarca(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-variante">Variante / presentación</label>
                <input
                  id="cat-prod-variante"
                  type="text"
                  placeholder="Ej. 1 kg, Suave, Pack ×6…"
                  value={varianteTxt}
                  onChange={(e) => setVarianteTxt(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-ubicacion">Ubicación en local</label>
                <input
                  id="cat-prod-ubicacion"
                  type="text"
                  placeholder="Ej. Góndola 2, Estante B"
                  value={ubicacion}
                  onChange={(e) => setUbicacion(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-cat">Categoría</label>
                <select
                  id="cat-prod-cat"
                  value={catId}
                  onChange={(e) => setCatId(e.target.value)}
                >
                  <option value="">Sin categoría</option>
                  {categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-prov">Proveedor</label>
                <select
                  id="cat-prod-prov"
                  value={provId}
                  onChange={(e) => setProvId(e.target.value)}
                >
                  <option value="">Sin proveedor habitual</option>
                  {proveedores.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-unidad">Unidad de medida</label>
                <select
                  id="cat-prod-unidad"
                  value={unidadId}
                  onChange={(e) => setUnidadId(e.target.value)}
                >
                  {unidades.length === 0 && <option value="">Unidad (un)</option>}
                  {unidades.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} ({u.codigo})
                    </option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-iva">Alícuota de IVA</label>
                <select
                  id="cat-prod-iva"
                  value={ivaId}
                  onChange={(e) => setIvaId(e.target.value)}
                >
                  <option value="">Por defecto</option>
                  {alicuotas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nombre}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="acciones-fila">
              <Switch
                activo={esPesable}
                etiqueta="Producto pesable"
                onChange={setEsPesable}
              />
              <Switch
                activo={favorito}
                etiqueta="Favorito en el POS"
                onChange={setFavorito}
              />
              {editId !== null && (
                <Switch
                  activo={activo}
                  etiqueta="Activo para la venta"
                  onChange={setActivo}
                />
              )}
            </div>
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(baseIdTabs, "precios")}
          labelledBy={obtenerIdTab(baseIdTabs, "precios")}
          oculto={tab !== "precios"}
        >
          <div className="form-stack">
            <div className="form-grid-2">
              {puedeVerCosto && (
                <div className="campo">
                  <label htmlFor="cat-prod-costo">Costo ($)</label>
                  <input
                    id="cat-prod-costo"
                    type="text"
                    inputMode="decimal"
                    className="mono"
                    placeholder="0,00"
                    value={costoPesos}
                    onChange={(e) => setCostoPesos(e.target.value)}
                  />
                </div>
              )}
              <div className="campo">
                <label htmlFor="cat-prod-precio">Precio de venta ($)</label>
                <input
                  id="cat-prod-precio"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  placeholder="0,00"
                  value={precioPesos}
                  onChange={(e) => setPrecioPesos(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-stock">
                  {editId !== null ? "Stock actual" : "Stock inicial"}
                </label>
                <input
                  id="cat-prod-stock"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  placeholder="0"
                  value={stockInicial}
                  disabled={editId !== null}
                  onChange={(e) => setStockInicial(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-stk-min">Stock mínimo</label>
                <input
                  id="cat-prod-stk-min"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  placeholder="0"
                  value={stockMin}
                  onChange={(e) => setStockMin(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="cat-prod-stk-obj">Stock objetivo</label>
                <input
                  id="cat-prod-stk-obj"
                  type="text"
                  inputMode="decimal"
                  className="mono"
                  placeholder="0"
                  value={stockObj}
                  onChange={(e) => setStockObj(e.target.value)}
                />
              </div>
            </div>

            <Switch
              activo={controlaStock}
              etiqueta="Controla stock automáticamente al vender y comprar"
              onChange={setControlaStock}
            />

            {editId !== null && (
              <div className="drawer-seccion">
                <h3 className="drawer-seccion-titulo">Ajuste manual de stock (Kardex)</h3>
                <div className="form-grid-2">
                  <div className="campo">
                    <label htmlFor="cat-ajuste-delta">Delta (+/-)</label>
                    <input
                      id="cat-ajuste-delta"
                      type="text"
                      inputMode="decimal"
                      className="mono"
                      placeholder="0"
                      value={ajusteDelta}
                      onChange={(e) => setAjusteDelta(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="cat-ajuste-motivo">Motivo del ajuste</label>
                    <input
                      id="cat-ajuste-motivo"
                      type="text"
                      placeholder="Ej. Reconteo físico, merma…"
                      value={ajusteMotivo}
                      onChange={(e) => setAjusteMotivo(e.target.value)}
                    />
                  </div>
                </div>
                <div className="acciones-fila">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void manejarAjusteStock()}
                  >
                    Aplicar ajuste
                  </button>
                </div>
              </div>
            )}
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(baseIdTabs, "variantes")}
          labelledBy={obtenerIdTab(baseIdTabs, "variantes")}
          oculto={tab !== "variantes"}
        >
          <div className="form-stack">
            <div className="drawer-seccion">
              <h3 className="drawer-seccion-titulo">Códigos de barras y bultos</h3>
              <div className="form-grid-2">
                <div className="campo">
                  <label htmlFor="cat-cod-nuevo">Código de barras</label>
                  <input
                    id="cat-cod-nuevo"
                    type="text"
                    spellCheck={false}
                    placeholder="7790001000012"
                    value={nuevoCodigo}
                    onChange={(e) => setNuevoCodigo(e.target.value)}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="cat-cod-bulto">Unid. por bulto</label>
                  <div className="input-con-boton">
                    <input
                      id="cat-cod-bulto"
                      type="text"
                      inputMode="decimal"
                      className="mono"
                      value={nuevoBulto}
                      onChange={(e) => setNuevoBulto(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={agregarCodigoLista}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Agregar código</span>
                    </button>
                  </div>
                </div>
              </div>
              <div className="acciones-fila">
                {codigos.length === 0 ? (
                  <span className="texto-suave">Sin códigos de barras adicionales.</span>
                ) : (
                  codigos.map((cb, idx) => (
                    <span key={`${cb.codigo}-${idx}`} className="chip info mono">
                      {cb.codigo} ×{formatearMilesimasEs(cb.cantidad_bulto_milli)}
                      <button
                        type="button"
                        className="btn btn-sm chip-quitar-btn"
                        aria-label={`Quitar código ${cb.codigo}`}
                        onClick={() => setCodigos((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>

            {variantesActivas && (
              <div className="drawer-seccion">
                <h3 className="drawer-seccion-titulo">
                  Variantes (talles, colores o medidas)
                </h3>
                <div className="form-grid-2">
                  <div className="campo">
                    <label htmlFor="cat-var-attr">Atributos</label>
                    <input
                      id="cat-var-attr"
                      type="text"
                      placeholder="Ej. Talle M / Negro"
                      value={nuevaVarAttr}
                      onChange={(e) => setNuevaVarAttr(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="cat-var-sku">SKU variante</label>
                    <input
                      id="cat-var-sku"
                      type="text"
                      value={nuevaVarSku}
                      onChange={(e) => setNuevaVarSku(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="cat-var-extra">Extra (+$)</label>
                    <input
                      id="cat-var-extra"
                      type="text"
                      inputMode="decimal"
                      className="mono"
                      placeholder="0,00"
                      value={nuevaVarExtra}
                      onChange={(e) => setNuevaVarExtra(e.target.value)}
                    />
                  </div>
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (!nuevaVarAttr.trim()) {
                          setErrorForm("Ingresá los atributos de la variante (por ej. Talle M / Negro).");
                          return;
                        }
                        if (!nuevaVarSku.trim()) {
                          setErrorForm("El SKU de la variante es obligatorio para que no se descarte al guardar.");
                          return;
                        }
                        const extraC = parsearCentavosEs(nuevaVarExtra || "0");
                        if (extraC === null) {
                          setErrorForm("El importe extra de la variante no es válido.");
                          return;
                        }
                        setErrorForm(null);
                        setVariantes((prev) => [
                          ...prev,
                          {
                            id: 0,
                            atributos_json: JSON.stringify({ etiqueta: nuevaVarAttr.trim() }),
                            sku_variante: nuevaVarSku.trim(),
                            stock_milli: 0,
                            precio_extra_centavos: extraC,
                            activa: true,
                          },
                        ]);
                        setNuevaVarAttr("");
                        setNuevaVarSku("");
                        setNuevaVarExtra("0");
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Agregar variante</span>
                    </button>
                  </div>
                </div>

                {variantes.map((v, idx) => (
                  <div key={`${v.id}-${v.sku_variante}-${idx}`} className="acciones-fila">
                    <MiniaturaProducto
                      src={v.imagen_hash ? thumbs[v.imagen_hash] : undefined}
                      alt={v.imagen_alt || v.sku_variante || "Variante"}
                      nombre={v.sku_variante || "VAR"}
                      tamano={36}
                    />
                    <span className={`chip ${v.sku_variante.trim() ? "info" : "warn"}`}>
                      {formatearAtributosVariante(v.atributos_json)} ·{" "}
                      <span className="mono">{v.sku_variante.trim() || "SKU requerido"}</span> · +
                      <span className="mono">{formatearCentavosEs(v.precio_extra_centavos)}</span>
                    </span>
                    {v.id > 0 && (
                      <>
                        <label className="btn btn-sm input-archivo-label">
                          Foto
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={async (ev) => {
                              const file = ev.target.files?.[0];
                              ev.target.value = "";
                              if (!file) return;
                              if (!MIMES_IMAGEN_PERMITIDOS.has(file.type)) {
                                setErrorForm(
                                  "Formato de imagen no permitido. Usá PNG, JPG o WEBP.",
                                );
                                return;
                              }
                              if (file.size > MAX_BYTES_IMAGEN_VARIANTE) {
                                setErrorForm("La imagen supera el tamaño máximo de 10 MB.");
                                return;
                              }
                              try {
                                const raw = await new Promise<string>((resolve, reject) => {
                                  const reader = new FileReader();
                                  reader.onload = () =>
                                    resolve(
                                      typeof reader.result === "string" ? reader.result : "",
                                    );
                                  reader.onerror = () =>
                                    reject(new Error("No se pudo leer el archivo de imagen."));
                                  reader.readAsDataURL(file);
                                });
                                const b64 = raw.includes(",") ? (raw.split(",")[1] ?? "") : raw;
                                const res = await guardarImagenVariante(
                                  v.id,
                                  b64,
                                  `${nombre} ${v.sku_variante}`.trim(),
                                );
                                const url = await obtenerImagenDataUrl(res.hash, "thumb");
                                if (url) onActualizarThumb(res.hash, url);
                                setVariantes((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? { ...x, imagen_hash: res.hash, imagen_alt: res.alt }
                                      : x,
                                  ),
                                );
                                notificar({
                                  id: "variante-foto-ok",
                                  tono: "exito",
                                  texto: "Foto de variante guardada.",
                                });
                              } catch (err) {
                                setErrorForm(
                                  extraerMensajeError(
                                    err,
                                    "No se pudo guardar la foto de la variante.",
                                  ),
                                );
                              }
                            }}
                          />
                        </label>
                        {v.imagen_hash && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              void eliminarImagenVariante(v.id)
                                .then(() =>
                                  setVariantes((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, imagen_hash: "" } : x,
                                    ),
                                  ),
                                )
                                .catch((err) =>
                                  setErrorForm(
                                    extraerMensajeError(err, "No se pudo quitar la foto."),
                                  ),
                                )
                            }
                          >
                            Quitar foto
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Quitar variante ${v.sku_variante || idx}`}
                      onClick={() => setVariantes((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(baseIdTabs, "lotes")}
          labelledBy={obtenerIdTab(baseIdTabs, "lotes")}
          oculto={tab !== "lotes"}
        >
          <div className="form-stack">
            <div className="drawer-seccion">
              <Switch
                activo={esCombo}
                etiqueta="Es combo / pack (descuenta componentes al vender)"
                onChange={setEsCombo}
              />
              {esCombo && (
                <div className="form-stack">
                  <div className="form-grid-2">
                    <div className="campo">
                      <label htmlFor="cat-comp-busq">Filtrar catálogo (servidor)</label>
                      <input
                        id="cat-comp-busq"
                        type="search"
                        placeholder="SKU o nombre en catálogo completo…"
                        value={compBusq}
                        onChange={(e) => setCompBusq(e.target.value)}
                      />
                    </div>
                    <Combobox
                      id="cat-comp-sel"
                      etiqueta="Componente"
                      opciones={compOpciones}
                      valor={compSelId}
                      placeholder="Elegí un producto…"
                      onChange={setCompSelId}
                    />
                  </div>
                  <div className="toolbar-inline">
                    <div className="campo">
                      <label htmlFor="cat-comp-cant">Cantidad</label>
                      <input
                        id="cat-comp-cant"
                        type="text"
                        inputMode="decimal"
                        className="mono"
                        value={compCant}
                        onChange={(e) => setCompCant(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={agregarComponenteCombo}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Agregar componente</span>
                    </button>
                  </div>
                  <div className="acciones-fila">
                    {comboComponentes.length === 0 ? (
                      <span className="texto-suave">Sin componentes cargados en el combo.</span>
                    ) : (
                      comboComponentes.map((cc, idx) => (
                        <span
                          key={`${cc.componente_producto_id}-${idx}`}
                          className="chip info mono"
                        >
                          {comboEtiquetas[cc.componente_producto_id] ??
                            `Producto #${cc.componente_producto_id}`}{" "}
                          ×{formatearMilesimasEs(cc.cantidad_milli)}
                          <button
                            type="button"
                            className="btn btn-sm chip-quitar-btn"
                            aria-label={`Quitar componente ${cc.componente_producto_id}`}
                            onClick={() =>
                              setComboComponentes((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {lotesActivos && (
              <div className="drawer-seccion">
                <h3 className="drawer-seccion-titulo">Lotes y vencimientos (FEFO)</h3>
                <div className="form-grid-2">
                  <div className="campo">
                    <label htmlFor="cat-lote-cod">Código de lote</label>
                    <input
                      id="cat-lote-cod"
                      type="text"
                      placeholder="Ej. L-2026-01"
                      value={nuevoLoteCod}
                      onChange={(e) => setNuevoLoteCod(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="cat-lote-vence">Vencimiento</label>
                    <input
                      id="cat-lote-vence"
                      type="date"
                      value={nuevoLoteVence}
                      onChange={(e) => setNuevoLoteVence(e.target.value)}
                    />
                  </div>
                </div>
                <div className="toolbar-inline">
                  <div className="campo">
                    <label htmlFor="cat-lote-cant">Cantidad</label>
                    <input
                      id="cat-lote-cant"
                      type="text"
                      inputMode="decimal"
                      className="mono"
                      value={nuevoLoteCant}
                      onChange={(e) => setNuevoLoteCant(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const cant = parsearMilesimas(nuevoLoteCant, false);
                      if (!nuevoLoteCod.trim() || !cant) return;
                      setLotes((prev) => [
                        ...prev,
                        {
                          id: 0,
                          lote: nuevoLoteCod.trim(),
                          vence_el: nuevoLoteVence,
                          cantidad_milli: cant,
                        },
                      ]);
                      setNuevoLoteCod("");
                      setNuevoLoteVence("");
                      setNuevoLoteCant("1");
                    }}
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>Agregar lote</span>
                  </button>
                </div>
                <div className="acciones-fila">
                  {lotes.map((lt, idx) => (
                    <span key={`${lt.lote}-${idx}`} className="chip info mono">
                      {lt.lote} ({lt.vence_el || "sin venc."}) ·{" "}
                      {formatearMilesimasEs(lt.cantidad_milli)}
                      <button
                        type="button"
                        className="btn btn-sm chip-quitar-btn"
                        aria-label={`Quitar lote ${lt.lote}`}
                        onClick={() => setLotes((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {seriesActivas && editId !== null && (
              <div className="drawer-seccion">
                <h3 className="drawer-seccion-titulo">Series y garantías</h3>
                <div className="form-grid-2">
                  <div className="campo">
                    <label htmlFor="cat-serie-num">N.º de serie / IMEI</label>
                    <input
                      id="cat-serie-num"
                      type="text"
                      value={nuevaSerie}
                      onChange={(e) => setNuevaSerie(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="cat-serie-dias">Garantía (días)</label>
                    <div className="input-con-boton">
                      <input
                        id="cat-serie-dias"
                        type="number"
                        min={0}
                        max={3650}
                        value={nuevaGarantiaDias}
                        onChange={(e) => setNuevaGarantiaDias(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          if (!nuevaSerie.trim()) return;
                          void guardarSerieProducto({
                            producto_id: editId,
                            serie: nuevaSerie.trim(),
                            garantia_dias: parsearEnteroNoNegativo(nuevaGarantiaDias, 3650) ?? 180,
                          })
                            .then((s) => {
                              setSeries((prev) => [s, ...prev]);
                              setNuevaSerie("");
                              notificar({
                                id: "producto-serie-ok",
                                tono: "exito",
                                texto: `Serie ${s.serie} registrada.`,
                              });
                            })
                            .catch((err) =>
                              setErrorForm(extraerMensajeError(err, "No se pudo guardar la serie.")),
                            );
                        }}
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>Agregar serie</span>
                      </button>
                    </div>
                  </div>
                </div>
                <div className="acciones-fila">
                  {series.map((s) => (
                    <span key={s.id} className="chip info mono">
                      {s.serie} ({s.estado} · {s.garantia_dias}d)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </TabPanel>

        <TabPanel
          id={obtenerIdPanelTab(baseIdTabs, "imagen")}
          labelledBy={obtenerIdTab(baseIdTabs, "imagen")}
          oculto={tab !== "imagen"}
        >
          <div className="form-stack">
            {editId !== null ? (
              <SelectorImagenProducto
                nombreReferencia={nombre || sku}
                dataUrl={imgDataUrl}
                alt={imgAlt}
                cargando={subiendoImg}
                onAltChange={setImgAlt}
                onSeleccionarArchivo={async (base64, _mime, altSug) => {
                  setSubiendoImg(true);
                  try {
                    const res = await guardarImagenProducto(editId, base64, altSug);
                    const dataUrl = await obtenerImagenDataUrl(res.hash, "full");
                    setImgDataUrl(dataUrl);
                    setImgAlt(res.alt);
                    notificar({
                      id: "producto-imagen-ok",
                      tono: "exito",
                      texto: "Imagen optimizada y guardada.",
                    });
                    await onGuardado("Imagen actualizada.", { mantenerFormulario: true });
                  } catch (err) {
                    setErrorForm(extraerMensajeError(err, "No se pudo guardar la imagen."));
                  } finally {
                    setSubiendoImg(false);
                  }
                }}
                onQuitar={async () => {
                  setSubiendoImg(true);
                  try {
                    await eliminarImagenProducto(editId);
                    setImgDataUrl(null);
                    setImgAlt("");
                    notificar({
                      id: "producto-imagen-del-ok",
                      tono: "exito",
                      texto: "Imagen eliminada.",
                    });
                    await onGuardado("Imagen eliminada.", { mantenerFormulario: true });
                  } catch (err) {
                    setErrorForm(extraerMensajeError(err, "No se pudo quitar la imagen."));
                  } finally {
                    setSubiendoImg(false);
                  }
                }}
              />
            ) : imgDataUrl ? (
              <div className="drawer-seccion">
                <div className="virtual-celda-flex">
                  <MiniaturaProducto
                    src={imgDataUrl}
                    alt={nombre || sku || "Foto pendiente desde el móvil"}
                    nombre={nombre || sku || "PR"}
                    tamano={80}
                  />
                  <div className="form-stack campo-grow">
                    <strong>Foto pendiente recibida del escáner móvil</strong>
                    <span className="texto-suave">
                      Se optimizará y vinculará automáticamente al guardar el producto.
                    </span>
                    <div className="acciones-fila">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setImgDataUrl(null);
                          onQuitarImagenPendiente?.();
                        }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span>Quitar foto pendiente</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="texto-suave">
                Guardá primero el producto para poder subir su imagen principal.
              </p>
            )}
          </div>
        </TabPanel>

        <div className="drawer-footer">
          <button type="button" className="btn" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primario" disabled={guardando}>
            <Save size={15} aria-hidden="true" />
            <span>{guardando ? "Guardando…" : editId ? "Actualizar producto" : "Guardar producto"}</span>
          </button>
        </div>
      </form>
    </Drawer>
  );
}
