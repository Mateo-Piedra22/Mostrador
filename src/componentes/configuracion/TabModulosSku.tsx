/**
 * Pestañas de perfil multirubro (8 módulos activables) y formato/generación de SKU.
 */

import type { Dispatch, FormEvent, SetStateAction } from "react";
import { Save, Sparkles } from "lucide-react";
import { SeccionCard } from "../ui/SeccionCard";
import type { ClaveModuloRubro } from "../../lib/ContextoPerfil";
import { parsearEnteroNoNegativo } from "../../lib/dinero";
import type { FormatoSkuModo, PerfilComercio } from "../../lib/perfil";
import type { ModulosRubro } from "../../lib/tauri";

const MAPA_ACENTOS_SKU: Record<string, string> = {
  á: "A",
  à: "A",
  ä: "A",
  â: "A",
  é: "E",
  è: "E",
  ë: "E",
  ê: "E",
  í: "I",
  ì: "I",
  ï: "I",
  î: "I",
  ó: "O",
  ò: "O",
  ö: "O",
  ô: "O",
  ú: "U",
  ù: "U",
  ü: "U",
  û: "U",
  ñ: "N",
  ç: "C",
};

function normalizarTokenSkuLocal(raw: string, maxLen?: number): string {
  let out = "";
  for (const ch of raw.trim()) {
    const lower = ch.toLowerCase();
    const mapped = MAPA_ACENTOS_SKU[lower];
    if (mapped) {
      out += mapped;
    } else if (/^[a-zA-Z0-9]$/.test(ch)) {
      out += ch.toUpperCase();
    }
  }
  return maxLen !== undefined ? out.slice(0, Math.max(1, maxLen)) : out;
}

/**
 * Calcula en vivo una vista previa idéntica a `construir_base_sku` en `src-tauri/src/catalogo/sku.rs`
 * para reflejar cambios todavía no guardados en `formato_sku_*`.
 */
export function calcularVistaPreviaSkuLocal(
  form: Pick<
    PerfilComercio,
    | "formato_sku_modo"
    | "formato_sku_prefijo"
    | "formato_sku_separador"
    | "formato_sku_ancho"
    | "formato_sku_plantilla"
    | "sku_secuencia"
  >,
): string {
  const sep = form.formato_sku_separador;
  const ancho = Math.min(8, Math.max(2, Math.trunc(form.formato_sku_ancho || 4)));
  const seq = Math.max(1, Math.trunc(form.sku_secuencia || 1));
  const num = String(seq).padStart(ancho, "0");
  const prefNorm = normalizarTokenSkuLocal(form.formato_sku_prefijo, 10) || "PROD";
  const catRaw = "Almacén";
  const nomRaw = "Yerba Mate";
  const marcaRaw = "Playadito";
  const talleRaw = "1kg";
  const colorRaw = "Verde";

  let base: string;
  if (form.formato_sku_modo === "manual") {
    const n = normalizarTokenSkuLocal(nomRaw, 6);
    base = n ? `${n}${sep}${num}` : `${prefNorm}${sep}${num}`;
  } else if (form.formato_sku_modo === "categoria") {
    const c = normalizarTokenSkuLocal(catRaw, 3) || "GEN";
    base = `${c}${sep}${num}`;
  } else if (form.formato_sku_modo === "plantilla") {
    const tpl = form.formato_sku_plantilla.trim() || "{CAT:3}-{NOM:3}-{NUM}";
    let out = "";
    let i = 0;
    while (i < tpl.length) {
      const ch = tpl[i] ?? "";
      if (ch === "{") {
        const cierre = tpl.indexOf("}", i + 1);
        const expr = cierre === -1 ? tpl.slice(i + 1) : tpl.slice(i + 1, cierre);
        i = cierre === -1 ? tpl.length : cierre + 1;
        const [claveRaw = "", limRaw] = expr.split(":");
        const clave = claveRaw.trim().toUpperCase();
        const lim = limRaw !== undefined ? (parsearEnteroNoNegativo(limRaw.trim()) ?? undefined) : undefined;
        if (clave === "CAT") out += normalizarTokenSkuLocal(catRaw, lim);
        else if (clave === "MARCA") out += normalizarTokenSkuLocal(marcaRaw, lim);
        else if (clave === "NOM") out += normalizarTokenSkuLocal(nomRaw, lim);
        else if (clave === "TALLE") out += normalizarTokenSkuLocal(talleRaw, lim);
        else if (clave === "COLOR") out += normalizarTokenSkuLocal(colorRaw, lim);
        else if (clave === "NUM" || clave === "SEQ") out += num;
        else out += normalizarTokenSkuLocal(clave, lim);
      } else {
        if (/^[a-zA-Z0-9\-_/.]$/.test(ch)) out += ch.toUpperCase();
        i += 1;
      }
    }
    const limpio = out
      .replace(/^[-_/.]+|[-_/.]+$/g, "")
      .replaceAll("--", "-")
      .replaceAll("__", "_");
    base = limpio || `${prefNorm}${sep}${num}`;
  } else if (form.formato_sku_modo === "codigo_barras") {
    base = `${prefNorm}${sep}${num}`;
  } else {
    base = `${prefNorm}${sep}${num}`;
  }
  return base.slice(0, 36);
}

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
    <SeccionCard
      titulo="Perfil multirubro adaptable"
      acciones={
        <span className="chip info">
          Activo:{" "}
          {PERFILES_RUBRO.find((r) => r.id === modulosCtx.rubro_activo)?.etiqueta ?? "General"}
        </span>
      }
    >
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
      <div className="form-grid-2">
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
    </SeccionCard>
  );
}

export function TabFormatoSku({
  form,
  setForm,
  skuPreview,
  tieneCambiosSinGuardar = false,
  puedeConfig,
  puedeEditarCatalogo,
  procesando,
  onGuardar,
  onGenerarSkus,
}: {
  form: PerfilComercio;
  setForm: Dispatch<SetStateAction<PerfilComercio>>;
  skuPreview: string;
  tieneCambiosSinGuardar?: boolean | undefined;
  puedeConfig: boolean;
  puedeEditarCatalogo: boolean;
  procesando: boolean;
  onGuardar: (ev: FormEvent) => void;
  onGenerarSkus: () => void;
}) {
  const previewEnVivo = tieneCambiosSinGuardar ? calcularVistaPreviaSkuLocal(form) : skuPreview;
  return (
    <SeccionCard
      titulo="Formato y generación de SKU"
      acciones={
        <div className="acciones-fila">
          <span className={`chip mono ${tieneCambiosSinGuardar ? "info" : "ok"}`}>
            {tieneCambiosSinGuardar ? `Vista previa sin guardar: ${previewEnVivo}` : `Próximo ejemplo: ${skuPreview}`}
          </span>
        </div>
      }
    >
      <form className="form-stack" onSubmit={onGuardar}>
        <div className="form-grid-4">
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
        </div>
      </form>
    </SeccionCard>
  );
}
