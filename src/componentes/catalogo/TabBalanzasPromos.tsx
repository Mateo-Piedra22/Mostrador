/**
 * Pestaña de balanzas EAN-13 (20–29) y promociones guiadas (sin exponer JSON crudo).
 */

import { useEffect, useState, type FormEvent } from "react";
import { Edit3, Pause, Play } from "lucide-react";
import { BadgeEstado } from "../ui/BadgeEstado";
import { Campo } from "../ui/Campo";
import { SeccionCard } from "../ui/SeccionCard";
import { Switch } from "../ui/Switch";
import {
  guardarConfigBalanza,
  guardarPromocion,
  type ConfigBalanza,
  type Promocion,
} from "../../lib/catalogo";
import {
  formatearBpsEs,
  formatearCentavosEs,
  formatearCentavosParaInput,
  parsearBpsEs,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
} from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";

type TipoPromoGuiada = "nxm" | "descuento_pct" | "precio_fijo" | "combo";

function formatearBpsParaInput(bps: number): string {
  const sinPorcentaje = formatearBpsEs(bps, 2).replace(/%$/, "");
  return sinPorcentaje.includes(",")
    ? sinPorcentaje.replace(/0+$/, "").replace(/,$/, "")
    : sinPorcentaje;
}

function parsearObjetoRegla(json: string): Record<string, unknown> {
  try {
    const val = JSON.parse(json) as unknown;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      return val as Record<string, unknown>;
    }
  } catch {
    // Regla malformada: se reemplaza al guardar con campos guiados.
  }
  return {};
}

function describirReglaPromo(p: Promocion): string {
  const obj = parsearObjetoRegla(p.reglas_json);
  if (p.tipo === "nxm") {
    const lleva = typeof obj["lleva"] === "number" ? obj["lleva"] : null;
    const paga = typeof obj["paga"] === "number" ? obj["paga"] : null;
    return lleva && paga ? `Lleva ${lleva}, paga ${paga}` : "Lleva N, paga M";
  }
  if (p.tipo === "descuento_pct") {
    const bps = typeof obj["bps"] === "number" ? obj["bps"] : null;
    return bps !== null ? `${formatearBpsEs(bps, 1)} de descuento` : "Descuento porcentual";
  }
  if (p.tipo === "precio_fijo") {
    const pf = typeof obj["precio_centavos"] === "number" ? obj["precio_centavos"] : null;
    return pf !== null ? `Precio fijo ${formatearCentavosEs(pf)}` : "Precio fijo";
  }
  if (p.tipo === "combo") {
    return typeof obj["descripcion"] === "string" && obj["descripcion"].trim()
      ? `Combo: ${obj["descripcion"].trim()}`
      : "Combo (regla personalizada)";
  }
  return p.tipo;
}

export function TabBalanzasPromos({
  balanza,
  onChangeBalanza,
  promos,
  balanzasActivas,
  combosActivos,
  puedeConfig,
  puedeEditar,
  onRecargarEstaticos,
  onMensaje,
}: {
  balanza: ConfigBalanza;
  onChangeBalanza: (b: ConfigBalanza) => void;
  promos: Promocion[];
  balanzasActivas: boolean;
  combosActivos: boolean;
  puedeConfig: boolean;
  puedeEditar: boolean;
  onRecargarEstaticos: () => Promise<void>;
  onMensaje: (m: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [editPromoId, setEditPromoId] = useState(0);
  const [editPromoActiva, setEditPromoActiva] = useState(true);
  const [editPromoDesde, setEditPromoDesde] = useState("");
  const [editPromoHasta, setEditPromoHasta] = useState("");
  const [editPromoProdIdTexto, setEditPromoProdIdTexto] = useState("");
  const [largoCodigoTexto, setLargoCodigoTexto] = useState(() => String(balanza.largo_codigo));
  const [largoValorTexto, setLargoValorTexto] = useState(() => String(balanza.largo_valor));
  const [promoNombre, setPromoNombre] = useState("");
  const [promoTipo, setPromoTipo] = useState<TipoPromoGuiada>("nxm");
  const [reglasComboJson, setReglasComboJson] = useState("{}");
  const [lleva, setLleva] = useState("2");
  const [paga, setPaga] = useState("1");
  const [descPct, setDescPct] = useState("10");
  const [precioFijoPesos, setPrecioFijoPesos] = useState("0");

  useEffect(() => {
    setLargoCodigoTexto(String(balanza.largo_codigo));
    setLargoValorTexto(String(balanza.largo_valor));
  }, [balanza.largo_codigo, balanza.largo_valor]);

  function limpiarPromo() {
    setEditPromoId(0);
    setEditPromoActiva(true);
    setEditPromoDesde("");
    setEditPromoHasta("");
    setEditPromoProdIdTexto("");
    setPromoNombre("");
    setPromoTipo("nxm");
    setReglasComboJson("{}");
    setLleva("2");
    setPaga("1");
    setDescPct("10");
    setPrecioFijoPesos("0");
  }

  function cargarPromoEdicion(p: Promocion) {
    const obj = parsearObjetoRegla(p.reglas_json);
    setEditPromoId(p.id);
    setEditPromoActiva(p.activa);
    setEditPromoDesde(p.desde);
    setEditPromoHasta(p.hasta);
    setEditPromoProdIdTexto(
      typeof obj["producto_id"] === "number" ? String(obj["producto_id"]) : "",
    );
    setPromoNombre(p.nombre);
    if (p.tipo === "descuento_pct") {
      setPromoTipo("descuento_pct");
      const bps = typeof obj["bps"] === "number" ? obj["bps"] : 1000;
      setDescPct(formatearBpsParaInput(bps));
    } else if (p.tipo === "precio_fijo") {
      setPromoTipo("precio_fijo");
      const pf = typeof obj["precio_centavos"] === "number" ? obj["precio_centavos"] : 0;
      setPrecioFijoPesos(formatearCentavosParaInput(pf));
    } else if (p.tipo === "combo") {
      setPromoTipo("combo");
      setReglasComboJson(p.reglas_json || "{}");
    } else if (p.tipo === "nxm") {
      setPromoTipo("nxm");
      setLleva(String(typeof obj["lleva"] === "number" ? obj["lleva"] : 2));
      setPaga(String(typeof obj["paga"] === "number" ? obj["paga"] : 1));
    } else {
      setPromoTipo("combo");
      setReglasComboJson(p.reglas_json || "{}");
      onMensaje({
        tipo: "info",
        texto: `Tipo de promoción "${p.tipo}" cargado sin convertir a N×M; revisá sus reglas antes de guardar.`,
      });
    }
  }

  async function manejarGuardarBalanza(ev: FormEvent) {
    ev.preventDefault();
    const lc = parsearEnteroNoNegativo(largoCodigoTexto, 7);
    const lv = parsearEnteroNoNegativo(largoValorTexto, 7);
    if (lc === null || lc < 3 || lv === null || lv < 3) {
      onMensaje({
        tipo: "err",
        texto: "Los dígitos de código y valor deben estar entre 3 y 7.",
      });
      return;
    }
    try {
      const res = await guardarConfigBalanza({
        ...balanza,
        largo_codigo: lc,
        largo_valor: lv,
      });
      onChangeBalanza(res);
      setLargoCodigoTexto(String(res.largo_codigo));
      setLargoValorTexto(String(res.largo_valor));
      emitirDatosActualizados();
      onMensaje({ tipo: "ok", texto: "Configuración de balanza EAN-13 guardada." });
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar la configuración de balanza."),
      });
    }
  }

  async function manejarAlternarActivaPromo(p: Promocion) {
    try {
      await guardarPromocion({ ...p, activa: !p.activa });
      emitirDatosActualizados();
      onMensaje({
        tipo: "ok",
        texto: `Promoción “${p.nombre}” ${p.activa ? "pausada" : "activada"}.`,
      });
      await onRecargarEstaticos();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cambiar el estado de la promoción."),
      });
    }
  }

  async function manejarGuardarPromo(ev: FormEvent) {
    ev.preventDefault();
    let payloadRegla: Record<string, unknown> = {};
    if (promoTipo === "nxm") {
      const n = parsearEnteroNoNegativo(lleva, 99);
      const m = parsearEnteroNoNegativo(paga, 99);
      if (!n || !m || m >= n) {
        onMensaje({
          tipo: "err",
          texto: "En promociones N×M, 'Lleva' debe ser mayor que 'Paga' y ambos positivos.",
        });
        return;
      }
      payloadRegla = { lleva: n, paga: m };
    } else if (promoTipo === "descuento_pct") {
      const bps = parsearBpsEs(descPct, false);
      if (bps === null || bps <= 0 || bps > 10000) {
        onMensaje({ tipo: "err", texto: "Ingresá un descuento válido entre 0,01% y 100%." });
        return;
      }
      payloadRegla = { bps };
    } else if (promoTipo === "precio_fijo") {
      const cents = parsearCentavosEs(precioFijoPesos);
      if (cents === null || cents < 0) {
        onMensaje({ tipo: "err", texto: "Ingresá un precio fijo válido en pesos." });
        return;
      }
      payloadRegla = { precio_centavos: cents };
    } else {
      try {
        const parsed: unknown = JSON.parse(reglasComboJson.trim() || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          onMensaje({ tipo: "err", texto: "Las reglas del combo deben ser un objeto JSON válido." });
          return;
        }
        payloadRegla = { ...(parsed as Record<string, unknown>) };
      } catch {
        onMensaje({ tipo: "err", texto: "Las reglas del combo no tienen un formato JSON válido." });
        return;
      }
    }

    const prodIdTrim = editPromoProdIdTexto.trim();
    const parsedProdId = parsearEnteroNoNegativo(prodIdTrim);
    if (parsedProdId === null || parsedProdId <= 0) {
      onMensaje({
        tipo: "err",
        texto: "Indicá el ID de producto al que se aplica la promoción (entero positivo).",
      });
      return;
    }
    payloadRegla["producto_id"] = parsedProdId;
    if (promoTipo === "combo") {
      const pc = payloadRegla["precio_centavos"];
      if (typeof pc !== "number" || !Number.isInteger(pc) || pc < 0) {
        onMensaje({
          tipo: "err",
          texto:
            'La regla combo requiere "precio_centavos" (entero no negativo); por ejemplo {"producto_id": 1, "precio_centavos": 1500}.',
        });
        return;
      }
    }

    if (editPromoDesde && editPromoHasta && editPromoHasta < editPromoDesde) {
      onMensaje({
        tipo: "err",
        texto: "La fecha de fin no puede ser anterior a la fecha de inicio.",
      });
      return;
    }

    try {
      await guardarPromocion({
        id: editPromoId,
        nombre: promoNombre.trim(),
        tipo: promoTipo,
        reglas_json: JSON.stringify(payloadRegla),
        desde: editPromoDesde,
        hasta: editPromoHasta,
        activa: editPromoActiva,
      });
      limpiarPromo();
      emitirDatosActualizados();
      onMensaje({ tipo: "ok", texto: "Promoción guardada." });
      await onRecargarEstaticos();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la promoción."),
      });
    }
  }

  return (
    <div className="form-stack">
      <SeccionCard
        titulo="Configuración de Balanzas EAN-13 (20–29)"
        subtitulo="Prefijos y longitudes para interpretar etiquetas emitidas por balanza."
        acciones={!balanzasActivas ? <BadgeEstado tono="warn">Desactivado</BadgeEstado> : undefined}
      >
        <form onSubmit={(e) => void manejarGuardarBalanza(e)} className="form-stack">
          <div className="form-grid-4">
            <Campo etiqueta="Prefijo peso" id="balanza-prefijo-peso">
              {(props) => (
                <input
                  {...props}
                  type="text"
                  maxLength={2}
                  className="mono"
                  disabled={!puedeConfig}
                  value={balanza.prefijo_peso}
                  onChange={(e) => onChangeBalanza({ ...balanza, prefijo_peso: e.target.value })}
                />
              )}
            </Campo>
            <Campo etiqueta="Prefijo precio" id="balanza-prefijo-precio">
              {(props) => (
                <input
                  {...props}
                  type="text"
                  maxLength={2}
                  className="mono"
                  disabled={!puedeConfig}
                  value={balanza.prefijo_precio}
                  onChange={(e) => onChangeBalanza({ ...balanza, prefijo_precio: e.target.value })}
                />
              )}
            </Campo>
            <Campo etiqueta="Dígitos código" id="balanza-digitos-codigo">
              {(props) => (
                <input
                  {...props}
                  type="text"
                  inputMode="numeric"
                  className="mono"
                  disabled={!puedeConfig}
                  value={largoCodigoTexto}
                  onChange={(e) => setLargoCodigoTexto(e.target.value)}
                  onBlur={() => {
                    const parsed = parsearEnteroNoNegativo(largoCodigoTexto, 7);
                    const finalVal = parsed !== null && parsed >= 3 ? parsed : 5;
                    setLargoCodigoTexto(String(finalVal));
                    onChangeBalanza({ ...balanza, largo_codigo: finalVal });
                  }}
                />
              )}
            </Campo>
            <Campo etiqueta="Dígitos valor" id="balanza-digitos-valor">
              {(props) => (
                <input
                  {...props}
                  type="text"
                  inputMode="numeric"
                  className="mono"
                  disabled={!puedeConfig}
                  value={largoValorTexto}
                  onChange={(e) => setLargoValorTexto(e.target.value)}
                  onBlur={() => {
                    const parsed = parsearEnteroNoNegativo(largoValorTexto, 7);
                    const finalVal = parsed !== null && parsed >= 3 ? parsed : 5;
                    setLargoValorTexto(String(finalVal));
                    onChangeBalanza({ ...balanza, largo_valor: finalVal });
                  }}
                />
              )}
            </Campo>
          </div>
          <div className="drawer-acciones-split">
            <Switch
              activo={balanza.habilitada}
              etiqueta="Balanza habilitada"
              deshabilitado={!puedeConfig}
              onChange={(v) => onChangeBalanza({ ...balanza, habilitada: v })}
            />
            <button type="submit" className="btn btn-primario" disabled={!puedeConfig}>
              Guardar reglas
            </button>
          </div>
        </form>
      </SeccionCard>

      <SeccionCard
        titulo={`Promociones (${promos.length})`}
        subtitulo="Reglas automáticas N×M, descuentos porcentuales o precios fijos."
        acciones={!combosActivos ? <BadgeEstado tono="warn">Desactivado</BadgeEstado> : undefined}
      >
        {puedeEditar && (
          <form onSubmit={(e) => void manejarGuardarPromo(e)} className="form-stack">
            <div className="form-grid-3">
              <div className="campo">
                <label htmlFor="promo-nombre">Nombre de promoción</label>
                <input
                  id="promo-nombre"
                  type="text"
                  placeholder="Ej. 2×1 Alfajores"
                  value={promoNombre}
                  onChange={(e) => setPromoNombre(e.target.value)}
                  required
                />
              </div>
              <div className="campo">
                <label htmlFor="promo-tipo">Tipo de promoción</label>
                <select
                  id="promo-tipo"
                  value={promoTipo}
                  onChange={(e) => setPromoTipo(e.target.value as TipoPromoGuiada)}
                >
                  <option value="nxm">Lleva N, paga M</option>
                  <option value="descuento_pct">Porcentaje de descuento</option>
                  <option value="precio_fijo">Precio fijo</option>
                  <option value="combo">Combo (regla personalizada)</option>
                </select>
              </div>
              {promoTipo === "nxm" && (
                <>
                  <div className="campo">
                    <label htmlFor="promo-lleva">Lleva (unidades)</label>
                    <input
                      id="promo-lleva"
                      type="text"
                      inputMode="numeric"
                      className="mono"
                      value={lleva}
                      onChange={(e) => setLleva(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="promo-paga">Paga (unidades)</label>
                    <input
                      id="promo-paga"
                      type="text"
                      inputMode="numeric"
                      className="mono"
                      value={paga}
                      onChange={(e) => setPaga(e.target.value)}
                    />
                  </div>
                </>
              )}
              {promoTipo === "descuento_pct" && (
                <div className="campo">
                  <label htmlFor="promo-pct">Descuento (%)</label>
                  <input
                    id="promo-pct"
                    type="text"
                    inputMode="decimal"
                    className="mono"
                    placeholder="10"
                    value={descPct}
                    onChange={(e) => setDescPct(e.target.value)}
                  />
                </div>
              )}
              {promoTipo === "precio_fijo" && (
                <div className="campo">
                  <label htmlFor="promo-pf">Precio fijo ($)</label>
                  <input
                    id="promo-pf"
                    type="text"
                    inputMode="decimal"
                    className="mono"
                    placeholder="0,00"
                    value={precioFijoPesos}
                    onChange={(e) => setPrecioFijoPesos(e.target.value)}
                  />
                </div>
              )}
              {promoTipo === "combo" && (
                <div className="campo">
                  <label htmlFor="promo-combo-json">Reglas JSON del combo</label>
                  <textarea
                    id="promo-combo-json"
                    rows={2}
                    className="mono"
                    placeholder='{"producto_id": 1, "precio_centavos": 1500, "descripcion": "Combo"}'
                    value={reglasComboJson}
                    onChange={(e) => setReglasComboJson(e.target.value)}
                  />
                  <small className="texto-suave">
                    Requiere <code>precio_centavos</code> y aplica al producto indicado arriba.
                  </small>
                </div>
              )}
              <div className="campo">
                <label htmlFor="promo-desde">Vigente desde</label>
                <input
                  id="promo-desde"
                  type="date"
                  value={editPromoDesde}
                  onChange={(e) => setEditPromoDesde(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="promo-hasta">Vigente hasta</label>
                <input
                  id="promo-hasta"
                  type="date"
                  value={editPromoHasta}
                  onChange={(e) => setEditPromoHasta(e.target.value)}
                />
              </div>
              <div className="campo">
                <label htmlFor="promo-prod-id">ID de producto (obligatorio)</label>
                <input
                  id="promo-prod-id"
                  type="text"
                  inputMode="numeric"
                  className="mono"
                  placeholder="Ej. 12"
                  aria-required="true"
                  value={editPromoProdIdTexto}
                  onChange={(e) => setEditPromoProdIdTexto(e.target.value)}
                />
              </div>
            </div>
            <div className="drawer-acciones-split">
              <Switch
                activo={editPromoActiva}
                etiqueta="Promoción activa"
                onChange={setEditPromoActiva}
              />
              <div className="acciones-fila">
                <button type="submit" className="btn btn-primario btn-sm">
                  {editPromoId > 0 ? "Actualizar" : "Guardar"}
                </button>
                {editPromoId > 0 && (
                  <button type="button" className="btn btn-sm" onClick={limpiarPromo}>
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          </form>
        )}
        <ul className="lista-editable">
          {promos.length === 0 ? (
            <li className="texto-suave">Sin promociones registradas aún.</li>
          ) : (
            promos.map((p) => (
              <li key={p.id} className="lista-editable-item">
                <span className="lista-editable-etiqueta">
                  <strong>{p.nombre}</strong> · {describirReglaPromo(p)}
                  {!p.activa && (
                    <>
                      {" "}
                      <BadgeEstado tono="warn">Pausada</BadgeEstado>
                    </>
                  )}
                  {(p.desde || p.hasta) && (
                    <small className="texto-suave">
                      {" "}
                      ({p.desde || "…"} → {p.hasta || "…"})
                    </small>
                  )}
                </span>
                {puedeEditar && (
                  <div className="acciones-fila">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void manejarAlternarActivaPromo(p)}
                      aria-label={`${p.activa ? "Pausar" : "Activar"} ${p.nombre}`}
                    >
                      {p.activa ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
                      <span>{p.activa ? "Pausar" : "Activar"}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      aria-label={`Editar ${p.nombre}`}
                      title={`Editar ${p.nombre}`}
                      onClick={() => cargarPromoEdicion(p)}
                    >
                      <Edit3 size={13} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </li>
            ))
          )}
        </ul>
      </SeccionCard>
    </div>
  );
}
