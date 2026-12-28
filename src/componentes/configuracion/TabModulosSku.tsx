/**
 * Pestañas de perfil multirubro (8 módulos activables) y formato/generación de SKU.
 */

import type { Dispatch, FormEvent, SetStateAction } from "react";
import { Save, Sparkles, Trash2 } from "lucide-react";
import type { ClaveModuloRubro } from "../../lib/ContextoPerfil";
import { parsearEnteroNoNegativo } from "../../lib/dinero";
import type { FormatoSkuModo, PerfilComercio } from "../../lib/perfil";
import type { ModulosRubro } from "../../lib/tauri";

export const PERFILES_RUBRO = [
  { id: "general", etiqueta: "General" },
  { id: "kiosco", etiqueta: "Kiosco" },
  { id: "almacen_fiambreria", etiqueta: "Almacén / Fiambrería" },
  { id: "indumentaria", etiqueta: "Indumentaria" },
  { id: "ferreteria", etiqueta: "Ferretería" },
  { id: "dietetica_farmacia", etiqueta: "Dietética / Farmacia" },
  { id: "electronica", etiqueta: "Electrónica" },
] as const;

const DEFINICION_MODULOS: Array<{
  clave: ClaveModuloRubro;
  titulo: string;
  detalle: string;
}> = [
  {
    clave: "mod_variantes",
    titulo: "Variantes y atributos",
    detalle: "Talles, colores, medidas y fotos por variante.",
  },
  {
    clave: "mod_balanzas_ean13",
    titulo: "Balanzas EAN-13 (20–29)",
    detalle: "Lectura automática de etiquetas con peso o importe embebido.",
  },
  {
    clave: "mod_lotes_vencimientos",
    titulo: "Lotes y vencimientos",
    detalle: "Trazabilidad FEFO en compras, catálogo, ventas y alertas.",
  },
  {
    clave: "mod_series_garantia",
    titulo: "Series y garantías",
    detalle: "Control por número de serie e IMEI para electrónica.",
  },
  {
    clave: "mod_listas_precios",
    titulo: "Listas de precios",
    detalle: "Minorista, mayorista y listas diferenciadas en el POS.",
  },
  {
    clave: "mod_combos_promos",
    titulo: "Combos y promociones",
    detalle: "Packs que descuentan componentes y ofertas por vigencia.",
  },
  {
    clave: "mod_cuentas_corrientes",
    titulo: "Cuentas corrientes",
    detalle: "Fiado bidireccional, señas y límites de crédito.",
  },
  {
    clave: "mod_arca_fiscal",
    titulo: "Facturación electrónica (ARCA)",
    detalle: "Emisión WSAA/WSFEv1, cola offline y comprobantes fiscales con código QR.",
  },
];

export function TabModulosRubro({
  modulosCtx,
  puedeConfig,
  onPresetRubro,
  onToggleModulo,
}: {
  modulosCtx: ModulosRubro;
  puedeConfig: boolean;
  onPresetRubro: (rubroId: string) => void;
  onToggleModulo: (clave: ClaveModuloRubro) => void;
}) {
  return (
    <section className="card form-stack" aria-label="Perfil multirubro adaptable">
      <div className="card-head">
        <h2>Perfil multirubro adaptable</h2>
        <span className="chip info">
          Activo:{" "}
          {PERFILES_RUBRO.find((r) => r.id === modulosCtx.rubro_activo)?.etiqueta ?? "General"}
        </span>
      </div>
      <div className="rubros-bar" role="group" aria-label="Perfiles predefinidos de rubro">
        {PERFILES_RUBRO.map((rubro) => (
          <button
            key={rubro.id}
            type="button"
            className={`btn btn-sm ${modulosCtx.rubro_activo === rubro.id ? "btn-primario" : ""}`}
            disabled={!puedeConfig}
            onClick={() => onPresetRubro(rubro.id)}
          >
            {rubro.etiqueta}
          </button>
        ))}
      </div>
      <div className="modulos-grid">
        {DEFINICION_MODULOS.map((m) => (
          <label key={m.clave} className="modulo-check">
            <input
              type="checkbox"
              checked={Boolean(modulosCtx[m.clave])}
              disabled={!puedeConfig}
              onChange={() => onToggleModulo(m.clave)}
            />
            <div>
              <strong>{m.titulo}</strong>
              <span>{m.detalle}</span>
            </div>
          </label>
        ))}
      </div>
    </section>
  );
}

export function TabFormatoSku({
  form,
  setForm,
  skuPreview,
  puedeConfig,
  puedeEditarCatalogo,
  procesando,
  onGuardar,
  onGenerarSkus,
  onLimpiarHuerfanas,
}: {
  form: PerfilComercio;
  setForm: Dispatch<SetStateAction<PerfilComercio>>;
  skuPreview: string;
  puedeConfig: boolean;
  puedeEditarCatalogo: boolean;
  procesando: boolean;
  onGuardar: (ev: FormEvent) => void;
  onGenerarSkus: () => void;
  onLimpiarHuerfanas: () => void;
}) {
  return (
    <form className="card form-stack" onSubmit={onGuardar}>
      <div className="card-head">
        <h2>Formato y generación de SKU</h2>
        <span className="chip ok mono">Próximo ejemplo: {skuPreview}</span>
      </div>

      <div className="form-grid">
        <div className="campo">
          <label htmlFor="sku-modo">Modo de generación</label>
          <select
            id="sku-modo"
            value={form.formato_sku_modo}
            disabled={!puedeConfig}
            onChange={(e) =>
              setForm((p) => ({ ...p, formato_sku_modo: e.target.value as FormatoSkuModo }))
            }
          >
            <option value="manual">Manual</option>
            <option value="secuencial">Secuencial (ART-0001)</option>
            <option value="categoria">Por categoría</option>
            <option value="plantilla">Plantilla personalizada</option>
            <option value="codigo_barras">Usar código de barras</option>
          </select>
        </div>
        <div className="campo">
          <label htmlFor="sku-prefijo">Prefijo</label>
          <input
            id="sku-prefijo"
            type="text"
            value={form.formato_sku_prefijo}
            disabled={!puedeConfig}
            onChange={(e) => setForm((p) => ({ ...p, formato_sku_prefijo: e.target.value }))}
          />
        </div>
        <div className="campo">
          <label htmlFor="sku-sep">Separador</label>
          <input
            id="sku-sep"
            type="text"
            maxLength={2}
            value={form.formato_sku_separador}
            disabled={!puedeConfig}
            onChange={(e) => setForm((p) => ({ ...p, formato_sku_separador: e.target.value }))}
          />
        </div>
        <div className="campo">
          <label htmlFor="sku-ancho">Dígitos secuenciales</label>
          <input
            id="sku-ancho"
            type="number"
            min={2}
            max={8}
            value={form.formato_sku_ancho}
            disabled={!puedeConfig}
            onChange={(e) =>
              setForm((p) => ({
                ...p,
                formato_sku_ancho: parsearEnteroNoNegativo(e.target.value, 8) ?? 4,
              }))
            }
          />
        </div>
      </div>

      <div className="campo">
        <label htmlFor="sku-plantilla">Plantilla</label>
        <input
          id="sku-plantilla"
          type="text"
          className="mono"
          value={form.formato_sku_plantilla}
          disabled={!puedeConfig}
          onChange={(e) => setForm((p) => ({ ...p, formato_sku_plantilla: e.target.value }))}
        />
        <small className="texto-suave">
          Tokens disponibles: {"{CAT}"}, {"{MARCA:3}"}, {"{NOM:3}"}, {"{TALLE}"}, {"{COLOR}"},{" "}
          {"{SEQ}"}.
        </small>
      </div>

      <label className="check-inline">
        <input
          type="checkbox"
          checked={form.sku_inmutable_impreso}
          disabled={!puedeConfig}
          onChange={(e) =>
            setForm((p) => ({ ...p, sku_inmutable_impreso: e.target.checked }))
          }
        />
        <span>
          <strong>Bloquear SKU si el producto ya tuvo ventas</strong>
          <small>Evita inconsistencias con etiquetas impresas y comprobantes previos.</small>
        </span>
      </label>

      <div className="acciones-fila">
        <button type="submit" className="btn btn-primario" disabled={!puedeConfig || procesando}>
          <Save size={15} aria-hidden="true" />
          <span>Guardar formato de SKU</span>
        </button>
        <button
          type="button"
          className="btn"
          disabled={!puedeEditarCatalogo || procesando}
          onClick={onGenerarSkus}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>Generar SKUs faltantes</span>
        </button>
        <button
          type="button"
          className="btn"
          disabled={!puedeConfig || procesando}
          onClick={onLimpiarHuerfanas}
        >
          <Trash2 size={15} aria-hidden="true" />
          <span>Limpiar imágenes huérfanas</span>
        </button>
      </div>
    </form>
  );
}
