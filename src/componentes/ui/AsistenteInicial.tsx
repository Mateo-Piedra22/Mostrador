/**
 * Asistente breve de 3 pasos para la primera corrida (`!onboarding_completado`).
 * Permite elegir rubro, completar datos mínimos del comercio y definir ancho de ticket,
 * o saltar en cualquier momento con `"Completar después"`.
 */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import { notificar } from "../../lib/avisos";
import { extraerMensajeError } from "../../lib/ipc";
import { guardarPerfilComercio, type AnchoTicketPerfil } from "../../lib/perfil";
import { actualizarModulosRubro, obtenerPresetRubro } from "../../lib/tauri";
import { AvisoEnLinea } from "./AvisoEnLinea";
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
  const { perfil, modulos, actualizarPerfilLocal, actualizarModulosLocal } = usePerfil();
  const [paso, setPaso] = useState<1 | 2 | 3>(1);
  const [rubro, setRubro] = useState(perfil.rubro_activo || "general");
  const [nombre, setNombre] = useState(perfil.nombre_comercio || "");
  const [direccion, setDireccion] = useState(perfil.direccion || "");
  const [ancho, setAncho] = useState<AnchoTicketPerfil>(perfil.ancho_ticket || "80mm");
  const [guardando, setGuardando] = useState(false);
  const [errorGuardado, setErrorGuardado] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const tituloPasoRef = useRef<HTMLHeadingElement>(null);
  const nombreInputRef = useRef<HTMLInputElement>(null);
  const montadoRef = useRef(true);
  const primerRenderRef = useRef(true);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  useModalAccesible({ abierto: true, contenedor: cardRef, noModal: true });

  useEffect(() => {
    if (primerRenderRef.current) {
      primerRenderRef.current = false;
      return;
    }
    if (paso === 2) {
      nombreInputRef.current?.focus();
    } else {
      tituloPasoRef.current?.focus();
    }
  }, [paso]);

  async function finalizar(saltar: boolean) {
    setGuardando(true);
    setErrorGuardado(null);
    const modulosPrevios = { ...modulos };
    let modulosAplicados = false;
    let modulosGuardados = modulosPrevios;

    try {
      if (!saltar) {
        const preset = await obtenerPresetRubro(rubro);
        modulosGuardados = await actualizarModulosRubro(preset);
        modulosAplicados = true;

        const guardado = await guardarPerfilComercio({
          ...perfil,
          ...modulosGuardados,
          nombre_comercio: nombre.trim() || perfil.nombre_comercio || "Mi Comercio",
          direccion: direccion.trim(),
          ancho_ticket: ancho,
          onboarding_completado: true,
        });
        actualizarModulosLocal(modulosGuardados);
        actualizarPerfilLocal(guardado);
        notificar({
          id: "onboarding-listo",
          tono: "exito",
          texto: "Todo listo para empezar a vender.",
        });
      } else {
        const guardado = await guardarPerfilComercio({
          ...perfil,
          onboarding_completado: true,
        });
        actualizarPerfilLocal(guardado);
      }
      if (montadoRef.current) onTerminar();
    } catch (err) {
      const detalle = extraerMensajeError(err, "No se pudo guardar la configuración inicial.");
      let mensajeFinal = detalle;

      if (modulosAplicados) {
        try {
          const revertidos = await actualizarModulosRubro(modulosPrevios);
          actualizarModulosLocal(revertidos);
          mensajeFinal = `${detalle} Se restauraron los módulos anteriores.`;
        } catch {
          // Si también falla la reversión, reflejamos el estado real guardado en la base.
          actualizarModulosLocal(modulosGuardados);
          mensajeFinal =
            "Los módulos del rubro se actualizaron, pero no se pudo guardar el perfil ni revertir los módulos. Revisá Configuración → Rubro y Módulos.";
        }
      }

      if (montadoRef.current) {
        setErrorGuardado(mensajeFinal);
        notificar({
          id: "onboarding-error",
          tono: "error",
          texto: mensajeFinal,
        });
      }
    } finally {
      if (montadoRef.current) setGuardando(false);
    }
  }

  function manejarSubmitPaso(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (guardando) return;
    setErrorGuardado(null);
    if (paso === 1) {
      setPaso(2);
    } else if (paso === 2) {
      setPaso(3);
    } else {
      void finalizar(false);
    }
  }

  return (
    <div className="login-wrap">
      <div ref={cardRef} className="card login-card asistente-card">
        <div className="card-head">
          <h1 className="asistente-titulo">Bienvenido a Mostrador</h1>
          <span className="chip info">Paso {paso} de 3</span>
        </div>

        <form onSubmit={manejarSubmitPaso} className="form-stack" noValidate>
          {errorGuardado && <AvisoEnLinea tono="err">{errorGuardado}</AvisoEnLinea>}

          {paso === 1 && (
            <div className="form-stack">
              <h2 ref={tituloPasoRef} tabIndex={-1} className="asistente-paso-titulo">
                Elegí tu rubro principal
              </h2>
              <p className="texto-suave">
                Activamos solo las opciones que tu local necesita desde el primer día.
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
              <h2 ref={tituloPasoRef} tabIndex={-1} className="asistente-paso-titulo">
                Datos de tu comercio
              </h2>
              <p className="texto-suave">
                Estos datos aparecen en el encabezado de tus comprobantes.
              </p>
              <div className="campo">
                <label htmlFor="onb-nombre">Nombre del comercio</label>
                <input
                  ref={nombreInputRef}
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
              <h2 ref={tituloPasoRef} tabIndex={-1} className="asistente-paso-titulo">
                Formato de comprobante
              </h2>
              <p className="texto-suave">
                Elegí el formato de comprobante que usás habitualmente.
              </p>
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

          <div className="asistente-pie">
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
                  disabled={guardando}
                  onClick={() => setPaso((p) => (p === 3 ? 2 : 1))}
                >
                  Atrás
                </button>
              )}
              <button type="submit" className="btn btn-primario btn-sm" disabled={guardando}>
                {paso < 3 ? "Siguiente" : guardando ? "Guardando…" : "Empezar a vender"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
