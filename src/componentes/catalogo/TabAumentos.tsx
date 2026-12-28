/**
 * Pestaña de aumento masivo con filtros reales por categoría/proveedor,
 * vista previa previa a aplicar, confirmación obligatoria e historial de cambios.
 */

import { useState } from "react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";
import { TablaDatos } from "../ui/TablaDatos";
import {
  aplicarAumentoMasivo,
  previsualizarAumentoMasivo,
  type Categoria,
  type HistorialPrecioItem,
  type Proveedor,
  type VistaPreviaAumento,
} from "../../lib/catalogo";
import {
  formatearCentavosEs,
  formatearEnteroEs,
  parsearBpsEs,
  parsearCentavosEs,
  parsearEnteroNoNegativo,
} from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";

function idOpcional(valor: string): number | null {
  const n = parsearEnteroNoNegativo(valor.trim());
  return n && n > 0 ? n : null;
}

export function TabAumentos({
  categorias,
  proveedores,
  historial,
  puedeEditar,
  puedeVerCosto,
  onRecargarTodo,
  onMensaje,
}: {
  categorias: Categoria[];
  proveedores: Proveedor[];
  historial: HistorialPrecioItem[];
  puedeEditar: boolean;
  puedeVerCosto: boolean;
  onRecargarTodo: () => Promise<void>;
  onMensaje: (m: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [campoAumento, setCampoAumento] = useState<"precio" | "costo">("precio");
  const [catAumentoId, setCatAumentoId] = useState("");
  const [provAumentoId, setProvAumentoId] = useState("");
  const [pctAumento, setPctAumento] = useState("10");
  const [redondeoPesos, setRedondeoPesos] = useState("10");
  const [motivoAumento, setMotivoAumento] = useState("");
  const [previa, setPrevia] = useState<VistaPreviaAumento[]>([]);
  const [confirmarAbierto, setConfirmarAbierto] = useState(false);
  const [aplicando, setAplicando] = useState(false);

  function construirFiltro(motivo: string) {
    const pctBps = parsearBpsEs(pctAumento, true);
    const redondeoC = parsearCentavosEs(redondeoPesos || "0");
    if (pctBps === null) {
      onMensaje({ tipo: "err", texto: "El porcentaje de ajuste no es válido." });
      return null;
    }
    if (redondeoC === null) {
      onMensaje({ tipo: "err", texto: "El múltiplo de redondeo en pesos no es válido." });
      return null;
    }
    return {
      categoria_id: idOpcional(catAumentoId),
      proveedor_id: idOpcional(provAumentoId),
      campo: campoAumento,
      porcentaje_bps: pctBps,
      redondeo_multiplo_centavos: redondeoC,
      motivo,
    };
  }

  async function manejarPrevia() {
    const filtro = construirFiltro(motivoAumento || "Vista previa");
    if (!filtro) return;
    try {
      const res = await previsualizarAumentoMasivo(filtro);
      setPrevia(res);
      onMensaje({
        tipo: "info",
        texto: `Vista previa lista: ${formatearEnteroEs(res.length)} producto(s) afectados.`,
      });
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar la vista previa."),
      });
    }
  }

  async function manejarAplicar() {
    if (aplicando) return;
    const filtro = construirFiltro(motivoAumento);
    if (!filtro) {
      setConfirmarAbierto(false);
      return;
    }
    setAplicando(true);
    try {
      const n = await aplicarAumentoMasivo(filtro);
      setConfirmarAbierto(false);
      setPrevia([]);
      setMotivoAumento("");
      emitirDatosActualizados();
      onMensaje({
        tipo: "ok",
        texto: `Aumento masivo aplicado a ${formatearEnteroEs(n)} producto(s).`,
      });
      await onRecargarTodo();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo aplicar el aumento masivo."),
      });
    } finally {
      setAplicando(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="panel-dos-columnas">
      <div className="form-stack">
        <section className="card form-stack">
          <h2>Aumento masivo con vista previa</h2>
          <div className="form-grid">
            <div className="campo">
              <label htmlFor="aum-campo">Campo a ajustar</label>
              <select
                id="aum-campo"
                aria-label="Campo a ajustar"
                value={campoAumento}
                onChange={(e) => {
                  setCampoAumento(e.target.value as "precio" | "costo");
                  setPrevia([]);
                }}
              >
                <option value="precio">Precio de venta</option>
                {puedeVerCosto && <option value="costo">Costo</option>}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="aum-cat">Categoría</label>
              <select
                id="aum-cat"
                aria-label="Categoría del aumento masivo"
                value={catAumentoId}
                onChange={(e) => {
                  setCatAumentoId(e.target.value);
                  setPrevia([]);
                }}
              >
                <option value="">Todas las categorías</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="aum-prov">Proveedor</label>
              <select
                id="aum-prov"
                aria-label="Proveedor del aumento masivo"
                value={provAumentoId}
                onChange={(e) => {
                  setProvAumentoId(e.target.value);
                  setPrevia([]);
                }}
              >
                <option value="">Todos los proveedores</option>
                {proveedores.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="aum-pct">Porcentaje de ajuste (%)</label>
              <input
                id="aum-pct"
                type="text"
                inputMode="decimal"
                placeholder="Ej. 10 o -5"
                aria-label="Porcentaje de ajuste"
                value={pctAumento}
                onChange={(e) => {
                  setPctAumento(e.target.value);
                  setPrevia([]);
                }}
              />
            </div>
            <div className="campo">
              <label htmlFor="aum-redondeo">Redondeo en pesos ($)</label>
              <input
                id="aum-redondeo"
                type="text"
                inputMode="decimal"
                placeholder="Ej. 10"
                aria-label="Redondeo en pesos"
                value={redondeoPesos}
                onChange={(e) => {
                  setRedondeoPesos(e.target.value);
                  setPrevia([]);
                }}
              />
            </div>
            <div className="campo">
              <label htmlFor="aum-motivo">Motivo obligatorio</label>
              <input
                id="aum-motivo"
                type="text"
                placeholder="Ej. Ajuste de lista mensual"
                aria-label="Motivo del aumento masivo"
                value={motivoAumento}
                onChange={(e) => setMotivoAumento(e.target.value)}
              />
            </div>
          </div>

          {previa.length > 50 && (
            <AvisoEnLinea tono="warn">
              Mostrando los primeros 50 de {formatearEnteroEs(previa.length)} productos afectados.
              Al confirmar se aplicará el ajuste sobre el total completo.
            </AvisoEnLinea>
          )}

          {previa.length > 0 && (
            <TablaDatos
              ariaLabel="Vista previa de aumento masivo"
              filas={previa.slice(0, 50)}
              obtenerClave={(it) => it.producto_id}
              vacio="No hay productos afectados."
              columnas={[
                { clave: "sku", titulo: "SKU", render: (it) => <span className="mono">{it.sku}</span> },
                { clave: "nombre", titulo: "Producto", render: (it) => <span dir="auto">{it.nombre}</span> },
                {
                  clave: "anterior",
                  titulo: "Anterior",
                  alineacion: "right",
                  render: (it) => <span className="mono">{formatearCentavosEs(it.valor_anterior_centavos)}</span>,
                },
                {
                  clave: "nuevo",
                  titulo: "Nuevo",
                  alineacion: "right",
                  render: (it) => (
                    <strong className="mono">{formatearCentavosEs(it.valor_nuevo_centavos)}</strong>
                  ),
                },
              ]}
            />
          )}
        </section>

        <section className="card form-stack">
          <h2>Historial reciente de precios</h2>
          <TablaDatos
            ariaLabel="Historial de precios"
            filas={historial}
            obtenerClave={(h) => h.id}
            vacio="Sin cambios registrados aún."
            columnas={[
              { clave: "fecha", titulo: "Fecha", render: (h) => <span className="mono">{h.fecha}</span> },
              { clave: "sku", titulo: "SKU", render: (h) => <span className="mono">{h.sku}</span> },
              { clave: "campo", titulo: "Campo", render: (h) => h.campo },
              {
                clave: "anterior",
                titulo: "Anterior",
                alineacion: "right",
                render: (h) => <span className="mono">{formatearCentavosEs(h.valor_anterior_centavos)}</span>,
              },
              {
                clave: "nuevo",
                titulo: "Nuevo",
                alineacion: "right",
                render: (h) => <span className="mono">{formatearCentavosEs(h.valor_nuevo_centavos)}</span>,
              },
              { clave: "motivo", titulo: "Origen / Motivo", render: (h) => `${h.origen}: ${h.motivo}` },
            ]}
          />
        </section>
      </div>

      <aside className="card form-stack sticky-aside" aria-label="Resumen del aumento masivo">
        <h2>Resumen del ajuste</h2>
        <dl className="form-stack" style={{ gap: 6, margin: 0, fontSize: "0.88rem" }}>
          <div>
            <dt className="texto-suave">Campo</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>
              {campoAumento === "costo" ? "Costo" : "Precio de venta"}
            </dd>
          </div>
          <div>
            <dt className="texto-suave">Categoría</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>
              {categorias.find((c) => String(c.id) === catAumentoId)?.nombre ?? "Todas"}
            </dd>
          </div>
          <div>
            <dt className="texto-suave">Proveedor</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>
              {proveedores.find((pr) => String(pr.id) === provAumentoId)?.nombre ?? "Todos"}
            </dd>
          </div>
          <div>
            <dt className="texto-suave">Ajuste y redondeo</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>
              {pctAumento || "0"}% · ${redondeoPesos || "0"}
            </dd>
          </div>
          <div>
            <dt className="texto-suave">Productos en vista previa</dt>
            <dd style={{ margin: 0, fontWeight: 600 }}>{formatearEnteroEs(previa.length)}</dd>
          </div>
          {motivoAumento.trim() && (
            <div>
              <dt className="texto-suave">Motivo</dt>
              <dd style={{ margin: 0 }}>{motivoAumento.trim()}</dd>
            </div>
          )}
        </dl>
        <div className="acciones-fila">
          <button
            type="button"
            className="btn"
            disabled={!puedeEditar || aplicando}
            onClick={() => void manejarPrevia()}
          >
            Previsualizar
          </button>
          <button
            type="button"
            className="btn btn-primario"
            disabled={!puedeEditar || aplicando || previa.length === 0 || !motivoAumento.trim()}
            onClick={() => setConfirmarAbierto(true)}
          >
            Aplicar a {formatearEnteroEs(previa.length)}
          </button>
        </div>
      </aside>
      </div>

      <DialogoConfirmacion
        abierto={confirmarAbierto}
        titulo="Confirmar aumento masivo"
        descripcion={`Se actualizará el ${campoAumento === "costo" ? "costo" : "precio de venta"} de ${formatearEnteroEs(previa.length)} producto(s) con un ajuste de ${pctAumento}% y redondeo $${redondeoPesos || "0"}. Motivo: ${motivoAumento.trim()}.`}
        etiquetaConfirmar={`Aplicar a ${formatearEnteroEs(previa.length)}`}
        procesando={aplicando}
        onConfirmar={() => void manejarAplicar()}
        onCancelar={() => setConfirmarAbierto(false)}
      />
    </div>
  );
}
