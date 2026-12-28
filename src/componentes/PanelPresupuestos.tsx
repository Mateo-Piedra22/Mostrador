import { useCallback, useEffect, useState } from "react";
import { formatearCentavosEs } from "../lib/dinero";
import {
  eliminarPresupuesto,
  guardarCarritoActivo,
  listarPresupuestos,
  prepararConversionPresupuesto,
  reabrirPresupuesto,
  type PresupuestoResumen,
} from "../lib/transacciones";

interface Props {
  onCargadoEnPos: () => void;
}

/** Listado de presupuestos con vencimiento real, reapertura y conversión segura al POS. */
export function PanelPresupuestos({ onCargadoEnPos }: Props) {
  const [lista, setLista] = useState<PresupuestoResumen[]>([]);
  const [filtro, setFiltro] = useState("");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    setLista(await listarPresupuestos(filtro || undefined));
  }, [filtro]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarConvertir(p: PresupuestoResumen) {
    try {
      const carrito = await prepararConversionPresupuesto(p.id, true, p.vencido);
      await guardarCarritoActivo(carrito);
      onCargadoEnPos();
    } catch (err) {
      const msg =
        err && typeof err === "object" && "mensaje" in err
          ? String((err as { mensaje: unknown }).mensaje)
          : "No se pudo cargar el presupuesto.";
      setAviso({ tipo: "err", texto: msg });
    }
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Presupuestos</h1>
        <p>Vencimiento real por fecha local, reapertura y carga al POS con precios vigentes.</p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <div className="acciones-fila">
        {["", "abiertos", "vencidos", "convertidos"].map((est) => (
          <button
            key={est || "todos"}
            type="button"
            className={`btn btn-sm ${filtro === est ? "btn-primario" : ""}`}
            onClick={() => setFiltro(est)}
          >
            {est === "" ? "Todos" : est.charAt(0).toUpperCase() + est.slice(1)}
          </button>
        ))}
      </div>

      <section className="card">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Vencimiento</th>
                <th>Total</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {lista.length === 0 ? (
                <tr>
                  <td colSpan={7} className="texto-suave">
                    No hay presupuestos para este filtro.
                  </td>
                </tr>
              ) : (
                lista.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">#{p.id}</td>
                    <td className="mono">{p.fecha}</td>
                    <td>{p.cliente_nombre}</td>
                    <td>
                      {p.dias_restantes === null
                        ? "—"
                        : p.dias_restantes > 0
                          ? `En ${p.dias_restantes} días`
                          : p.dias_restantes === 0
                            ? "Vence hoy"
                            : `Vencido hace ${Math.abs(p.dias_restantes)} días`}
                    </td>
                    <td className="mono">{formatearCentavosEs(p.total_centavos)}</td>
                    <td>{p.vencido ? "Vencido" : p.estado}</td>
                    <td className="acciones-fila">
                      {p.estado === "abierto" ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primario"
                          onClick={() => void manejarConvertir(p)}
                        >
                          Cargar en POS
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            await reabrirPresupuesto(p.id);
                            await cargar();
                          }}
                        >
                          Reabrir
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await eliminarPresupuesto(p.id);
                          await cargar();
                        }}
                      >
                        Borrar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
