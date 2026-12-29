/**
 * Alta de compra multi-ítem con buscador server-side (sin tope fijo de 200 productos — `CHW-013`).
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Combobox, type OpcionCombobox } from "../ui/Combobox";
import { SeccionCard } from "../ui/SeccionCard";
import { TablaDatos } from "../ui/TablaDatos";
import {
  listarProductosCatalogo,
  obtenerUltimoCostoProducto,
  registrarCompra,
  resolverCodigoBarrasPos,
  type CompraItemEntrada,
  type ProductoCatalogo,
  type Proveedor,
} from "../../lib/catalogo";
import {
  calcularTotalLinea,
  formatearCentavosEs,
  formatearCentavosParaInput,
  formatearMilesimasEs,
  parsearCentavosEs,
  parsearMilesimas,
} from "../../lib/dinero";
import {
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../../lib/escanerHid";
import { useConfigEscanerHid } from "../../lib/escaner_movil";
import { enEntornoTauri, extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";

export function FormNuevaCompra({
  proveedores,
  lotesActivos,
  onCompraRegistrada,
  onAviso,
}: {
  proveedores: Proveedor[];
  lotesActivos: boolean;
  onCompraRegistrada: () => Promise<void>;
  onAviso: (aviso: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [compProvId, setCompProvId] = useState("");
  const [compNro, setCompNro] = useState("");
  const [busqProd, setBusqProd] = useState("");
  const [resultados, setResultados] = useState<ProductoCatalogo[]>([]);
  const [prodSel, setProdSel] = useState<ProductoCatalogo | null>(null);
  const [compCant, setCompCant] = useState("1");
  const [compCosto, setCompCosto] = useState("0");
  const [compLote, setCompLote] = useState("");
  const [compVence, setCompVence] = useState("");
  const [actualizarPrecioVenta, setActualizarPrecioVenta] = useState(false);
  const [itemsCompra, setItemsCompra] = useState<CompraItemEntrada[]>([]);
  const [pagadoDeCaja, setPagadoDeCaja] = useState(false);
  const [registrando, setRegistrando] = useState(false);
  const prodSelRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const cfgHid = useConfigEscanerHid();

  useEscanerHidGlobal(
    (raw) => {
      if (!enEntornoTauri()) return;
      const parsed = parsearCodigoEscaner(raw);
      const cod =
        parsed.tipo === "gs1"
          ? (parsed.gtin ?? parsed.raw)
          : parsed.tipo === "codigo"
            ? parsed.codigo
            : parsed.raw;
      void resolverCodigoBarrasPos(cod)
        .then((res) => {
          if (!res) {
            reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
            onAviso({ tipo: "err", texto: `No se encontró el producto para “${cod}”.` });
            return;
          }
          const loteScan = parsed.tipo === "gs1" ? (parsed.lote ?? undefined) : undefined;
          const venceScan = parsed.tipo === "gs1" ? (parsed.vencimiento ?? undefined) : undefined;
          setItemsCompra((prev) => [
            ...prev,
            {
              producto_id: res.producto_id,
              sku: res.sku,
              nombre: res.nombre,
              cantidad_milli: res.cantidad_milli,
              costo_unit_centavos: res.costo_centavos ?? 0,
              lote: lotesActivos ? loteScan : undefined,
              vence_el: lotesActivos ? venceScan : undefined,
            },
          ]);
          reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
          onAviso({
            tipo: "ok",
            texto: `Agregado por escáner: ${res.nombre}${loteScan ? ` (Lote ${loteScan})` : ""}.`,
          });
        })
        .catch((err) => {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          onAviso({ tipo: "err", texto: extraerMensajeError(err, `Error al leer “${cod}”.`) });
        });
    },
    {
      activo: true,
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
    },
  );

  useEffect(() => {
    const seq = ++searchSeqRef.current;
    const timer = window.setTimeout(() => {
      void listarProductosCatalogo(busqProd.trim(), null, true, false, 40, 0)
        .then((pag) => {
          if (seq === searchSeqRef.current) setResultados(pag.items);
        })
        .catch((err) => {
          if (seq === searchSeqRef.current) {
            setResultados([]);
            onAviso({
              tipo: "err",
              texto: extraerMensajeError(err, "No se pudo buscar productos en el catálogo."),
            });
          }
        });
    }, busqProd.trim() ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [busqProd, onAviso]);

  const opcionesProd = useMemo<OpcionCombobox[]>(() => {
    const mapa = new Map<string, OpcionCombobox>();
    if (prodSel) {
      mapa.set(String(prodSel.id), {
        valor: String(prodSel.id),
        etiqueta: prodSel.nombre,
        subtexto: prodSel.sku,
        etiquetaExtra:
          prodSel.costo_centavos !== null ? formatearCentavosEs(prodSel.costo_centavos) : undefined,
      });
    }
    for (const p of resultados) {
      mapa.set(String(p.id), {
        valor: String(p.id),
        etiqueta: p.nombre,
        subtexto: p.sku,
        etiquetaExtra:
          p.costo_centavos !== null ? formatearCentavosEs(p.costo_centavos) : undefined,
      });
    }
    return Array.from(mapa.values());
  }, [resultados, prodSel]);

  const totalCompraCentavos = useMemo(
    () =>
      itemsCompra.reduce(
        (acc, it) => acc + calcularTotalLinea(it.costo_unit_centavos, it.cantidad_milli),
        0,
      ),
    [itemsCompra],
  );

  async function seleccionarProducto(idStr: string) {
    if (!idStr) {
      prodSelRef.current = null;
      setProdSel(null);
      setBusqProd("");
      return;
    }
    const prod = resultados.find((p) => String(p.id) === idStr) ?? null;
    if (!prod) return;
    prodSelRef.current = prod.id;
    setProdSel(prod);
    if (prod.costo_centavos !== null) {
      setCompCosto(formatearCentavosParaInput(prod.costo_centavos));
    }
    if (!compProvId && prod.proveedor_id) {
      setCompProvId(String(prod.proveedor_id));
    }
    try {
      const ultimo = await obtenerUltimoCostoProducto(prod.id);
      if (prodSelRef.current !== prod.id) return;
      if (ultimo) {
        const ref = ultimo.ultimo_costo_compra_centavos ?? ultimo.costo_actual_centavos;
        if (ref > 0) setCompCosto(formatearCentavosParaInput(ref));
      }
    } catch {
      // Mantiene el costo de catálogo ya cargado.
    }
  }

  function agregarRenglon() {
    if (!prodSel) {
      onAviso({ tipo: "err", texto: "Seleccioná un producto para agregar." });
      return;
    }
    const cantMilli = parsearMilesimas(compCant, false);
    if (cantMilli === null) {
      onAviso({ tipo: "err", texto: "Ingresá una cantidad válida mayor a cero." });
      return;
    }
    const costoC = parsearCentavosEs(compCosto || "0");
    if (costoC === null) {
      onAviso({ tipo: "err", texto: "Ingresá un costo unitario válido." });
      return;
    }
    setItemsCompra((prev) => [
      ...prev,
      {
        producto_id: prodSel.id,
        sku: prodSel.sku,
        nombre: prodSel.nombre,
        cantidad_milli: cantMilli,
        costo_unit_centavos: costoC,
        lote: lotesActivos && compLote.trim() ? compLote.trim() : undefined,
        vence_el: lotesActivos && compVence.trim() ? compVence.trim() : undefined,
      },
    ]);
    prodSelRef.current = null;
    setProdSel(null);
    setBusqProd("");
    setCompCant("1");
    setCompCosto("0");
    setCompLote("");
    setCompVence("");
  }

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (registrando) return;
    if (itemsCompra.length === 0) {
      onAviso({ tipo: "err", texto: "Agregá al menos un renglón a la compra." });
      return;
    }
    const prov = proveedores.find((p) => String(p.id) === compProvId);
    setRegistrando(true);
    try {
      const res = await registrarCompra({
        proveedor_id: prov ? prov.id : null,
        proveedor_nombre: prov?.nombre ?? "",
        nro_comprobante: compNro,
        pagado_de_caja: pagadoDeCaja,
        actualizar_costo: true,
        actualizar_precio_venta: actualizarPrecioVenta,
        nota: "",
        items: itemsCompra,
      });
      setItemsCompra([]);
      setCompNro("");
      setActualizarPrecioVenta(false);
      emitirDatosActualizados();
      if (res.alertas_suba_costo && res.alertas_suba_costo.length > 0) {
        const resumen = res.alertas_suba_costo
          .map((a) => `${a.nombre} (+${a.suba_pct_texto})`)
          .join(" · ");
        onAviso({
          tipo: "info",
          texto: `Compra #${res.id} registrada. Alerta de suba de costo: ${resumen}`,
        });
      } else {
        onAviso({
          tipo: "ok",
          texto: `Compra #${res.id} registrada por ${formatearCentavosEs(res.total_centavos)}.`,
        });
      }
      await onCompraRegistrada();
    } catch (err) {
      onAviso({ tipo: "err", texto: extraerMensajeError(err, "No se pudo registrar la compra.") });
    } finally {
      setRegistrando(false);
    }
  }

  return (
    <SeccionCard
      titulo="Registrar compra"
      subtitulo="Buscá productos en el catálogo completo o escaneá con pistola HID para sumar renglones."
    >
      <form className="form-stack" onSubmit={(e) => void manejarSubmit(e)}>
        <div className="form-grid-2">
          <div className="campo">
            <label htmlFor="comp-prov">Proveedor</label>
            <select
              id="comp-prov"
              value={compProvId}
              onChange={(e) => setCompProvId(e.target.value)}
            >
              <option value="">Sin proveedor / contado</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="comp-nro">N° comprobante</label>
            <input
              id="comp-nro"
              type="text"
              placeholder="Ej.: A-0001-00004521"
              value={compNro}
              onChange={(e) => setCompNro(e.target.value)}
            />
          </div>
        </div>

        <div className="acciones-fila">
          <label className="check-inline">
            <input
              type="checkbox"
              checked={pagadoDeCaja}
              onChange={(e) => setPagadoDeCaja(e.target.checked)}
            />
            <span>Pagado de caja física</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={actualizarPrecioVenta}
              onChange={(e) => setActualizarPrecioVenta(e.target.checked)}
            />
            <span>Recalcular precio de venta si subió el costo</span>
          </label>
        </div>

        <div className="compra-renglon-grid">
          <div
            className="flex-1-min-0"
            onChangeCapture={(e) => {
              const target = e.target;
              if (
                target instanceof HTMLInputElement &&
                target.getAttribute("role") === "combobox"
              ) {
                setBusqProd(target.value);
              }
            }}
          >
            <Combobox
              id="comp-prod-combo"
              etiqueta="Producto"
              opciones={opcionesProd}
              valor={prodSel ? String(prodSel.id) : ""}
              placeholder="Buscar por nombre o SKU en el catálogo…"
              onChange={(val) => void seleccionarProducto(val)}
            />
          </div>
          <div className="campo">
            <label htmlFor="comp-cant">Cantidad</label>
            <input
              id="comp-cant"
              type="text"
              inputMode="decimal"
              className="mono"
              value={compCant}
              onChange={(e) => setCompCant(e.target.value)}
            />
          </div>
          <div className="campo">
            <label htmlFor="comp-costo">Costo unit. ($)</label>
            <input
              id="comp-costo"
              type="text"
              inputMode="decimal"
              className="mono"
              value={compCosto}
              onChange={(e) => setCompCosto(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn-sm" onClick={agregarRenglon}>
            <Plus size={14} aria-hidden="true" />
            <span>Agregar</span>
          </button>
        </div>

        {lotesActivos && (
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="comp-lote">Lote (opcional)</label>
              <input
                id="comp-lote"
                type="text"
                value={compLote}
                onChange={(e) => setCompLote(e.target.value)}
              />
            </div>
            <div className="campo">
              <label htmlFor="comp-vence">Vencimiento (opcional)</label>
              <input
                id="comp-vence"
                type="date"
                value={compVence}
                onChange={(e) => setCompVence(e.target.value)}
              />
            </div>
          </div>
        )}

        {itemsCompra.length > 0 && (
          <TablaDatos
            ariaLabel="Renglones de compra"
            alturaMaxima="var(--tabla-max-h-drawer)"
            filas={itemsCompra}
            obtenerClave={(it, idx) => `${it.sku}-${idx}`}
            columnas={[
              { clave: "sku", titulo: "SKU", tipo: "codigo", nowrap: true, render: (it) => it.sku },
              { clave: "nombre", titulo: "Producto", render: (it) => <span dir="auto">{it.nombre}</span> },
              ...(lotesActivos
                ? [
                    {
                      clave: "lote",
                      titulo: "Lote / Vto.",
                      tipo: "codigo" as const,
                      nowrap: true,
                      render: (it: CompraItemEntrada) =>
                        `${it.lote || "—"} ${it.vence_el ? `(${it.vence_el})` : ""}`.trim(),
                    },
                  ]
                : []),
              {
                clave: "cant",
                titulo: "Cantidad",
                tipo: "numero",
                render: (it) => formatearMilesimasEs(it.cantidad_milli),
              },
              {
                clave: "costo",
                titulo: "Costo unit.",
                tipo: "numero",
                render: (it) => formatearCentavosEs(it.costo_unit_centavos),
              },
              {
                clave: "sub",
                titulo: "Subtotal",
                tipo: "numero",
                render: (it) =>
                  formatearCentavosEs(calcularTotalLinea(it.costo_unit_centavos, it.cantidad_milli)),
              },
              {
                clave: "quitar",
                titulo: "Quitar",
                tipo: "acciones",
                render: (it) => (
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    aria-label={`Quitar ${it.nombre}`}
                    title={`Quitar ${it.nombre}`}
                    onClick={() => setItemsCompra((prev) => prev.filter((x) => x !== it))}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                ),
              },
            ]}
          />
        )}

        <div className="drawer-acciones-split">
          <strong className="mono">Total: {formatearCentavosEs(totalCompraCentavos)}</strong>
          <button
            type="submit"
            className="btn btn-primario"
            disabled={itemsCompra.length === 0 || registrando}
          >
            {registrando ? "Registrando…" : `Registrar compra (${itemsCompra.length})`}
          </button>
        </div>
      </form>
    </SeccionCard>
  );
}
