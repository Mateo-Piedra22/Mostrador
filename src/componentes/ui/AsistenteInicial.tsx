/**
 * Asistente breve de 3 pasos para la primera corrida (`!onboarding_completado`).
 * Permite elegir rubro, completar datos mínimos del comercio y definir ancho de ticket,
 * o saltar en cualquier momento con `"Completar después"`.
 */

import { useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import { notificar } from "../../lib/avisos";
import { extraerMensajeError } from "../../lib/ipc";
import {
  guardarPerfilComercio,
  type AnchoTicketPerfil,
} from "../../lib/perfil";
import { actualizarModulosRubro, obtenerPresetRubro } from "../../lib/tauri";
import { useModalAccesible } from "./useModalAccesible";

const RUBROS = [
  { id: "general", etiqueta: "Comercio general" },
  { id: "kiosco", etiqueta: "Kiosco" },
  { id: "almacen_fiambreria", etiqueta: "Almacén / Fiambrería" },
  { id: "indumentaria", etiqueta: "Indumentaria" },
  { id: "ferreteria", etiqueta: "Ferretería" },
  { id: "dietetica_farmacia", etiqueta: "Dietética / Farmacia" },
  { id: "electronica", etiqueta: "Electrónica" },
] as const;

export function AsistenteInicial({ onTerminar }: { onTerminar: () => void }) {
  const { perfil, actualizarPerfilLocal, actualizarModulosLocal } = usePerfil();
  const [paso, setPaso] = useState<1 | 2 | 3>(1);
  const [rubro, setRubro] = useState(perfil.rubro_activo || "general");
  const [nombre, setNombre] = useState(perfil.nombre_comercio || "");
  const [direccion, setDireccion] = useState(perfil.direccion || "");
  const [ancho, setAncho] = useState<AnchoTicketPerfil>(perfil.ancho_ticket || "80mm");
  const [guardando, setGuardando] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const montadoRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useModalAccesible({ abierto: true, contenedor: cardRef, noModal: true });

  async function finalizar(saltar: boolean) {
    setGuardando(true);
    try {
      if (!saltar) {
        const preset = await obtenerPresetRubro(rubro);
        const modGuardados = await actualizarModulosRubro(preset);
        actualizarModulosLocal(modGuardados);
        const guardado = await guardarPerfilComercio({
          ...perfil,
          ...modGuardados,
          nombre_comercio: nombre.trim() || perfil.nombre_comercio || "Mi Comercio",
          direccion: direccion.trim(),
          ancho_ticket: ancho,
          onboarding_completado: true,
        });
        actualizarPerfilLocal(guardado);
        notificar({ id: "onboarding-listo", tono: "exito", texto: "Todo listo para empezar a vender." });
      } else {
        const guardado = await guardarPerfilComercio({
          ...perfil,
          onboarding_completado: true,
        });
        actualizarPerfilLocal(guardado);
      }
      if (montadoRef.current) onTerminar();
    } catch (err) {
      if (montadoRef.current) {
        notificar({
          id: "onboarding-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo guardar la configuración inicial."),
        });
      }
    } finally {
      if (montadoRef.current) setGuardando(false);
    }
  }

  return (
    <div className="login-wrap">
      <div ref={cardRef} className="card login-card" style={{ maxWidth: 520 }}>
        <div className="card-head">
          <h1 style={{ margin: 0, fontSize: "1.3rem" }}>Bienvenido a Mostrador</h1>
          <span className="chip info">Paso {paso} de 3</span>
        </div>

        {paso === 1 && (
          <div className="form-stack">
            <p className="texto-suave">
              Elegí el rubro principal para activar solo las opciones que tu local necesita.
            </p>
            <div className="rubros-bar" role="group" aria-label="Rubro principal">
              {RUBROS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`btn btn-sm ${rubro === r.id ? "btn-primario" : ""}`}
                  aria-pressed={rubro === r.id}
                  onClick={() => setRubro(r.id)}
                >
                  {r.etiqueta}
                </button>
              ))}
            </div>
          </div>
        )}

        {paso === 2 && (
          <div className="form-stack">
            <p className="texto-suave">Estos datos aparecen en el encabezado de tus comprobantes.</p>
            <div className="campo">
              <label htmlFor="onb-nombre">Nombre del comercio</label>
              <input
                id="onb-nombre"
                type="text"
                autoComplete="off"
                placeholder="Ej.: Almacén San Martín"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
              />
            </div>
            <div className="campo">
              <label htmlFor="onb-dir">Dirección (opcional)</label>
              <input
                id="onb-dir"
                type="text"
                autoComplete="off"
                placeholder="Ej.: Av. Rivadavia 1234"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
              />
            </div>
          </div>
        )}

        {paso === 3 && (
          <div className="form-stack">
            <p className="texto-suave">Elegí el formato de comprobante que usás habitualmente.</p>
            <div className="acciones-fila" role="group" aria-label="Ancho de comprobante">
              {(
                [
                  ["58mm", "Ticket 58 mm"],
                  ["80mm", "Ticket 80 mm"],
                  ["a4", "Hoja A4"],
                ] as const
              ).map(([id, etiq]) => (
                <button
                  key={id}
                  type="button"
                  className={`btn ${ancho === id ? "btn-primario" : ""}`}
                  aria-pressed={ancho === id}
                  onClick={() => setAncho(id)}
                >
                  {etiq}
                </button>
              ))}
            </div>
            <div className="alerta ok">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Podés cambiar cualquier ajuste luego desde Configuración.</span>
            </div>
          </div>
        )}

        <div className="acciones-fila" style={{ justifyContent: "space-between", marginTop: 6 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={guardando}
            onClick={() => void finalizar(true)}
          >
            Completar después
          </button>
          <div className="acciones-fila">
            {paso > 1 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPaso((p) => (p === 3 ? 2 : 1))}
              >
                Atrás
              </button>
            )}
            {paso < 3 ? (
              <button
                type="button"
                className="btn btn-primario btn-sm"
                onClick={() => setPaso((p) => (p === 1 ? 2 : 3))}
              >
                Siguiente
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primario btn-sm"
                disabled={guardando}
                onClick={() => void finalizar(false)}
              >
                {guardando ? "Guardando…" : "Empezar a vender"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
