import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { FileCheck2, Landmark, QrCode, RefreshCw } from "lucide-react";
import {
  cargarCredencialArca,
  generarQrCobro,
  guardarConfigArca,
  guardarConfigCobroDigital,
  listarColaArca,
  obtenerConfigArca,
  obtenerConfigCobroDigital,
  procesarColaArca,
  type ConfigArca,
  type ConfigCobroDigital,
  type ItemColaArca,
} from "../lib/arca";
import { usePerfil } from "../lib/ContextoPerfil";
import { useSesion } from "../lib/ContextoSesion";
import { parsearCentavosEs, parsearEnteroNoNegativo } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";

type PestanaArca = "config" | "cola" | "cobros";

function nombreComprobante(tipo: number): string {
  switch (tipo) {
    case 1:
      return "Factura A";
    case 3:
      return "NC A";
    case 6:
      return "Factura B";
    case 8:
      return "NC B";
    case 11:
      return "Factura C";
    case 13:
      return "NC C";
    default:
      return `Cmp ${tipo}`;
  }
}

export function PanelArcaCobros() {
  const { moduloActivo, perfil } = usePerfil();
  const arcaActiva = moduloActivo("mod_arca_fiscal");
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");

  const [pestana, setPestana] = useState<PestanaArca>("config");
  const [arca, setArca] = useState<ConfigArca>({
    habilitado: false,
    ambiente: "homologacion",
    cuit_emisor: "",
    razon_social: "",
    punto_venta: 1,
    condicion_iva: "monotributo",
    inicio_actividades: "",
    certificado_cargado: false,
    clave_cargada: false,
    emitir_nc_automatica: true,
  });
  const [cola, setCola] = useState<ItemColaArca[]>([]);
  const [cobros, setCobros] = useState<ConfigCobroDigital>({
    qr_habilitado: false,
    proveedor: "transferencia_3_0",
    alias_cbu: "",
    nombre_comercio_qr: perfil.nombre_comercio || "Comercio",
    ciudad_qr: "Buenos Aires",
    mp_habilitado: false,
    mp_pos_external_id: "",
    mp_user_id: "",
  });
  const [montoPrueba, setMontoPrueba] = useState("1500");
  const [qrGenerado, setQrGenerado] = useState("");
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(
    null,
  );

  const cargar = useCallback(async () => {
    try {
      const [cfgA, items, cfgC] = await Promise.all([
        obtenerConfigArca(),
        listarColaArca(100),
        obtenerConfigCobroDigital(),
      ]);
      setArca(cfgA);
      setCola(items);
      setCobros(cfgC);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo cargar la configuración fiscal y de cobros."),
      });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarGuardarArca(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const saved = await guardarConfigArca(arca);
      setArca(saved);
      setMensaje({ tipo: "ok", texto: "Configuración ARCA guardada correctamente." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración ARCA."),
      });
    }
  }

  async function manejarSubirPem(
    tipo: "certificado" | "clave",
    ev: ChangeEvent<HTMLInputElement>,
  ) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const contenido = await file.text();
      const saved = await cargarCredencialArca(tipo, contenido);
      setArca(saved);
      setMensaje({
        tipo: "ok",
        texto:
          tipo === "certificado"
            ? "Certificado X.509 validado y resguardado fuera del repositorio."
            : "Clave privada validada y resguardada fuera del repositorio.",
      });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Archivo PEM inválido."),
      });
    }
  }

  async function manejarProcesarCola() {
    setMensaje(null);
    try {
      const n = await procesarColaArca();
      setMensaje({
        tipo: "ok",
        texto: `Cola outbox procesada (simulación de homologación): ${n} comprobante(s).`,
      });
      await cargar();
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo procesar la cola ARCA."),
      });
    }
  }

  async function manejarGuardarCobros(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const saved = await guardarConfigCobroDigital(cobros);
      setCobros(saved);
      setMensaje({ tipo: "ok", texto: "Configuración de cobros digitales guardada." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la configuración de cobros."),
      });
    }
  }

  async function manejarGenerarQr() {
    setMensaje(null);
    const cents = parsearCentavosEs(montoPrueba);
    if (cents === null || cents <= 0) {
      setMensaje({ tipo: "err", texto: "Ingresá un monto de prueba positivo válido." });
      return;
    }
    try {
      const payload = await generarQrCobro(cents, "PRUEBA-POS");
      setQrGenerado(payload);
      setMensaje({ tipo: "ok", texto: "Payload QR EMVCo generado con CRC-16 exacto." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar el QR de cobro."),
      });
    }
  }

  return (
    <>
      <div className="encabezado-pagina">
        <h1>ARCA / AFIP y Cobros Digitales</h1>
        <p>
          Simulación local de homologación (la emisión real WSAA/WSFEv1 en producción llega en Fase
          10) y configuración preliminar de QR interoperable / Mercado Pago.
        </p>
      </div>

      {!arcaActiva && (
        <div className="alerta info" role="status">
          <span>
            El módulo ARCA fiscal está desactivado en Configuración. Podés dejar listos tus datos
            de homologación; la emisión fiscal real WSFEv1 se habilitará en la Fase 10.
          </span>
        </div>
      )}

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <div className="rubros-bar" role="tablist" aria-label="Secciones ARCA y cobros">
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "config"}
          className={`btn btn-sm ${pestana === "config" ? "btn-primario" : ""}`}
          onClick={() => setPestana("config")}
        >
          <Landmark size={14} aria-hidden="true" /> Configuración ARCA
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "cola"}
          className={`btn btn-sm ${pestana === "cola" ? "btn-primario" : ""}`}
          onClick={() => setPestana("cola")}
        >
          <FileCheck2 size={14} aria-hidden="true" /> Cola Outbox ({cola.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === "cobros"}
          className={`btn btn-sm ${pestana === "cobros" ? "btn-primario" : ""}`}
          onClick={() => setPestana("cobros")}
        >
          <QrCode size={14} aria-hidden="true" /> QR y Mercado Pago
        </button>
      </div>

      {pestana === "config" && (
        <section className="card">
          <h2>Credenciales y parámetros fiscales</h2>
          <form className="acciones-fila" onSubmit={(e) => void manejarGuardarArca(e)}>
            <label className="chip">
              <input
                type="checkbox"
                checked={arca.habilitado}
                disabled={!puedeConfig}
                onChange={(e) => setArca({ ...arca, habilitado: e.target.checked })}
              />{" "}
              Habilitado
            </label>
            <select
              aria-label="Ambiente ARCA"
              value={arca.ambiente}
              disabled={!puedeConfig}
              onChange={(e) =>
                setArca({ ...arca, ambiente: e.target.value as ConfigArca["ambiente"] })
              }
            >
              <option value="homologacion">Homologación (Simulación local)</option>
              <option value="produccion">Producción (Bloqueada hasta Fase 10)</option>
            </select>
            <input
              type="text"
              placeholder="CUIT emisor"
              aria-label="CUIT emisor"
              spellCheck={false}
              value={arca.cuit_emisor}
              disabled={!puedeConfig}
              onChange={(e) => setArca({ ...arca, cuit_emisor: e.target.value })}
            />
            <input
              type="text"
              placeholder="Razón social"
              aria-label="Razón social"
              value={arca.razon_social}
              disabled={!puedeConfig}
              onChange={(e) => setArca({ ...arca, razon_social: e.target.value })}
            />
            <input
              type="number"
              min={1}
              max={99999}
              placeholder="Pto. venta"
              aria-label="Punto de venta"
              value={arca.punto_venta}
              disabled={!puedeConfig}
              onChange={(e) =>
                setArca({
                  ...arca,
                  punto_venta: parsearEnteroNoNegativo(e.target.value, 99999) ?? 1,
                })
              }
            />
            <select
              aria-label="Condición frente al IVA"
              value={arca.condicion_iva}
              disabled={!puedeConfig}
              onChange={(e) => setArca({ ...arca, condicion_iva: e.target.value })}
            >
              <option value="monotributo">Monotributo (C)</option>
              <option value="responsable_inscripto">Resp. Inscripto (A/B)</option>
              <option value="exento">Exento (C)</option>
            </select>
            <label className="chip">
              <input
                type="checkbox"
                checked={arca.emitir_nc_automatica}
                disabled={!puedeConfig}
                onChange={(e) => setArca({ ...arca, emitir_nc_automatica: e.target.checked })}
              />{" "}
              NC automática en devoluciones
            </label>
            <button type="submit" className="btn btn-primario" disabled={!puedeConfig}>
              Guardar ARCA
            </button>
          </form>

          {puedeConfig && (
            <div className="acciones-fila" style={{ marginTop: 14 }}>
              <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                Cargar certificado (.crt/.pem) {arca.certificado_cargado ? "✓" : ""}
                <input
                  type="file"
                  accept=".crt,.pem"
                  className="sr-only"
                  onChange={(e) => void manejarSubirPem("certificado", e)}
                />
              </label>
              <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                Cargar clave privada (.key) {arca.clave_cargada ? "✓" : ""}
                <input
                  type="file"
                  accept=".key,.pem"
                  className="sr-only"
                  onChange={(e) => void manejarSubirPem("clave", e)}
                />
              </label>
            </div>
          )}
        </section>
      )}

      {pestana === "cola" && (
        <section className="card">
          <div className="card-head">
            <h2>Cola outbox offline ARCA</h2>
            {puedeConfig && (
              <button
                type="button"
                className="btn btn-primario btn-sm"
                onClick={() => void manejarProcesarCola()}
              >
                <RefreshCw size={14} aria-hidden="true" /> Procesar pendientes
              </button>
            )}
          </div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Cola outbox ARCA">
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Tipo</th>
                  <th>Pto Vta / Nro</th>
                  <th>Estado</th>
                  <th>CAE</th>
                  <th>Vto.</th>
                  <th>Último error</th>
                </tr>
              </thead>
              <tbody>
                {cola.map((it) => (
                  <tr key={it.id}>
                    <td className="mono">{it.id}</td>
                    <td>{nombreComprobante(it.tipo_comprobante)}</td>
                    <td className="mono">
                      {String(it.punto_venta).padStart(4, "0")}-
                      {it.numero_comprobante ? String(it.numero_comprobante).padStart(8, "0") : "—"}
                    </td>
                    <td>
                      <span
                        className={`chip ${it.estado === "emitido" ? "ok" : it.estado === "error" ? "err" : "info"}`}
                      >
                        {it.estado}
                      </span>
                    </td>
                    <td className="mono">{it.cae || "—"}</td>
                    <td>{it.cae_vencimiento || "—"}</td>
                    <td>{it.error_ultimo || "—"}</td>
                  </tr>
                ))}
                {cola.length === 0 && (
                  <tr>
                    <td colSpan={7} className="texto-suave">
                      No hay comprobantes en la cola fiscal.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {pestana === "cobros" && (
        <div className="modulos-grid">
          <section className="card">
            <h2>QR Interoperable (Transferencia 3.0) y Mercado Pago</h2>
            <form className="acciones-fila" onSubmit={(e) => void manejarGuardarCobros(e)}>
              <label className="chip">
                <input
                  type="checkbox"
                  checked={cobros.qr_habilitado}
                  disabled={!puedeConfig}
                  onChange={(e) => setCobros({ ...cobros, qr_habilitado: e.target.checked })}
                />{" "}
                QR habilitado
              </label>
              <input
                type="text"
                placeholder="Alias / CBU / CVU"
                aria-label="Alias, CBU o CVU"
                spellCheck={false}
                value={cobros.alias_cbu}
                disabled={!puedeConfig}
                onChange={(e) => setCobros({ ...cobros, alias_cbu: e.target.value })}
              />
              <input
                type="text"
                placeholder="Nombre en QR"
                aria-label="Nombre de comercio en QR"
                value={cobros.nombre_comercio_qr}
                disabled={!puedeConfig}
                onChange={(e) => setCobros({ ...cobros, nombre_comercio_qr: e.target.value })}
              />
              <input
                type="text"
                placeholder="Ciudad"
                aria-label="Ciudad del comercio"
                value={cobros.ciudad_qr}
                disabled={!puedeConfig}
                onChange={(e) => setCobros({ ...cobros, ciudad_qr: e.target.value })}
              />
              <input
                type="text"
                placeholder="MP External POS ID"
                aria-label="ID externo POS de Mercado Pago"
                spellCheck={false}
                value={cobros.mp_pos_external_id}
                disabled={!puedeConfig}
                onChange={(e) => setCobros({ ...cobros, mp_pos_external_id: e.target.value })}
              />
              <button type="submit" className="btn btn-primario" disabled={!puedeConfig}>
                Guardar cobros
              </button>
            </form>
          </section>

          <section className="card">
            <h2>Probar payload QR EMVCo</h2>
            <div className="acciones-fila">
              <input
                type="text"
                inputMode="decimal"
                placeholder="Ej.: 1500,00"
                aria-label="Monto de prueba en pesos"
                value={montoPrueba}
                onChange={(e) => setMontoPrueba(e.target.value)}
              />
              <button type="button" className="btn btn-primario" onClick={() => void manejarGenerarQr()}>
                Generar QR
              </button>
            </div>
            {qrGenerado && (
              <p className="mono" style={{ overflowWrap: "anywhere", marginTop: 12 }}>
                {qrGenerado}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
