/**
 * Pestaña de balanzas EAN-13 (20–29) y promociones guiadas (sin exponer JSON crudo).
 */

import { useState, type FormEvent } from "react";
import { Edit3 } from "lucide-react";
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

type TipoPromoGuiada = "nxm" | "descuento_pct" | "precio_fijo";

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
  const [editPromoProdId, setEditPromoProdId] = useState<number | null>(null);
  const [promoNombre, setPromoNombre] = useState("");
  const [promoTipo, setPromoTipo] = useState<TipoPromoGuiada>("nxm");
  const [lleva, setLleva] = useState("2");
  const [paga, setPaga] = useState("1");
  const [descPct, setDescPct] = useState("10");
  const [precioFijoPesos, setPrecioFijoPesos] = useState("0");

  function limpiarPromo() {
    setEditPromoId(0);
    setEditPromoActiva(true);
    setEditPromoDesde("");
    setEditPromoHasta("");
    setEditPromoProdId(null);
    setPromoNombre("");
    setPromoTipo("nxm");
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
    setEditPromoProdId(typeof obj["producto_id"] === "number" ? obj["producto_id"] : null);
    setPromoNombre(p.nombre);
    if (p.tipo === "descuento_pct") {
      setPromoTipo("descuento_pct");
      const bps = typeof obj["bps"] === "number" ? obj["bps"] : 1000;
      setDescPct(String(bps / 100).replace(".", ","));
    } else if (p.tipo === "precio_fijo") {
      setPromoTipo("precio_fijo");
      const pf = typeof obj["precio_centavos"] === "number" ? obj["precio_centavos"] : 0;
      setPrecioFijoPesos(formatearCentavosParaInput(pf));
    } else {
      setPromoTipo("nxm");
      setLleva(String(typeof obj["lleva"] === "number" ? obj["lleva"] : 2));
      setPaga(String(typeof obj["paga"] === "number" ? obj["paga"] : 1));
    }
  }

  async function manejarGuardarBalanza(ev: FormEvent) {
    ev.preventDefault();
    try {
      const res = await guardarConfigBalanza(balanza);
      onChangeBalanza(res);
      onMensaje({ tipo: "ok", texto: "Configuración de balanza EAN-13 guardada." });
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar la configuración de balanza."),
      });
    }
  }

  async function manejarGuardarPromo(ev: FormEvent) {
    ev.preventDefault();
    let payloadRegla: Record<string, number> = {};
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
    } else {
      const cents = parsearCentavosEs(precioFijoPesos);
      if (cents === null || cents < 0) {
        onMensaje({ tipo: "err", texto: "Ingresá un precio fijo válido en pesos." });
        return;
      }
      payloadRegla = { precio_centavos: cents };
    }

    if (editPromoProdId !== null) {
      payloadRegla["producto_id"] = editPromoProdId;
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
    <div className="modulos-grid">
      <section className="card form-stack">
        <h2>
          Configuración de Balanzas EAN-13 (20–29){" "}
          {!balanzasActivas && <span className="chip warn">Desactivado</span>}
        </h2>
        <form onSubmit={(e) => void manejarGuardarBalanza(e)} className="acciones-fila">
          <label className="chip">
            <input
              type="checkbox"
              checked={balanza.habilitada}
              disabled={!puedeConfig}
              onChange={(e) => onChangeBalanza({ ...balanza, habilitada: e.target.checked })}
            />{" "}
            Habilitada
          </label>
          <label>
            Prefijo peso
            <input
              type="text"
              maxLength={2}
              disabled={!puedeConfig}
              value={balanza.prefijo_peso}
              onChange={(e) => onChangeBalanza({ ...balanza, prefijo_peso: e.target.value })}
            />
          </label>
          <label>
            Prefijo precio
            <input
              type="text"
              maxLength={2}
              disabled={!puedeConfig}
              value={balanza.prefijo_precio}
              onChange={(e) => onChangeBalanza({ ...balanza, prefijo_precio: e.target.value })}
            />
          </label>
          <label>
            Dígitos código
            <input
              type="number"
              min={3}
              max={7}
              disabled={!puedeConfig}
              value={balanza.largo_codigo}
              onChange={(e) =>
                onChangeBalanza({
                  ...balanza,
                  largo_codigo: parsearEnteroNoNegativo(e.target.value, 7) ?? 5,
                })
              }
            />
          </label>
          <label>
            Dígitos valor
            <input
              type="number"
              min={3}
              max={7}
              disabled={!puedeConfig}
              value={balanza.largo_valor}
              onChange={(e) =>
                onChangeBalanza({
                  ...balanza,
                  largo_valor: parsearEnteroNoNegativo(e.target.value, 7) ?? 5,
                })
              }
            />
          </label>
          <button type="submit" className="btn btn-primario" disabled={!puedeConfig}>
            Guardar reglas
          </button>
        </form>
      </section>

      <section className="card form-stack">
        <h2>
          Promociones ({promos.length}){" "}
          {!combosActivos && <span className="chip warn">Desactivado</span>}
        </h2>
        {puedeEditar && (
          <form onSubmit={(e) => void manejarGuardarPromo(e)} className="form-stack">
            <div className="form-grid">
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
                </select>
              </div>
              {promoTipo === "nxm" && (
                <>
                  <div className="campo">
                    <label htmlFor="promo-lleva">Lleva (unidades)</label>
                    <input
                      id="promo-lleva"
                      type="number"
                      min={2}
                      max={99}
                      value={lleva}
                      onChange={(e) => setLleva(e.target.value)}
                    />
                  </div>
                  <div className="campo">
                    <label htmlFor="promo-paga">Paga (unidades)</label>
                    <input
                      id="promo-paga"
                      type="number"
                      min={1}
                      max={98}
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
            </div>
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
          </form>
        )}
        <ul>
          {promos.map((p) => (
            <li key={p.id} className="acciones-fila" style={{ marginBottom: 4 }}>
              <span>
                <strong>{p.nombre}</strong> · {describirReglaPromo(p)}
              </span>
              {puedeEditar && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => cargarPromoEdicion(p)}
                >
                  <Edit3 size={12} aria-hidden="true" /> Editar
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
