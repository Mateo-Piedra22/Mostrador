import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Barcode, Printer } from "lucide-react";
import {
  abrirCajonDinero,
  generarEtiquetaSvg,
  guardarConfigImpresora,
  imprimirTicketPrueba,
  obtenerConfigImpresora,
  type ConfigImpresora,
} from "../lib/reportes_impresion";

export function PanelImpresionEtiquetas() {
  const [cfg, setCfg] = useState<ConfigImpresora>({
    tipo_conexion: "navegador",
    ancho_mm: 80,
    host_tcp: "",
    puerto_tcp: 9100,
    nombre_spooler: "",
    abrir_cajon_efectivo: false,
    cortar_papel: true,
    copias: 1,
  });
  const [formato, setFormato] = useState<"ean13" | "code128">("ean13");
  const [codigo, setCodigo] = useState("779000112233");
  const [tituloEtiq, setTituloEtiq] = useState("Producto de ejemplo");
  const [precioEtiq, setPrecioEtiq] = useState("$ 1.500,00");
  const [copiasEtiq, setCopiasEtiq] = useState(4);
  const [svg, setSvg] = useState("");
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const actual = await obtenerConfigImpresora();
      setCfg(actual);
    } catch {
      setMensaje({ tipo: "err", texto: "No se pudo leer la configuración de impresora." });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const saved = await guardarConfigImpresora(cfg);
      setCfg(saved);
      setMensaje({ tipo: "ok", texto: "Configuración térmica guardada." });
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "No se pudo guardar la impresora.",
      });
    }
  }

  async function manejarPrueba() {
    setMensaje(null);
    try {
      const res = await imprimirTicketPrueba();
      setMensaje({ tipo: "ok", texto: res });
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "Error enviando ticket de prueba.",
      });
    }
  }

  async function manejarCajon() {
    setMensaje(null);
    try {
      const res = await abrirCajonDinero();
      setMensaje({ tipo: "ok", texto: res });
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "Error abriendo cajón de dinero.",
      });
    }
  }

  async function manejarGenerarEtiqueta(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const s = await generarEtiquetaSvg(formato, codigo);
      setSvg(s);
    } catch (e) {
      setMensaje({
        tipo: "err",
        texto: e instanceof Error ? e.message : "No se pudo generar el código de barras.",
      });
    }
  }

  return (
    <>
      <div className="encabezado-pagina">
        <h1>Impresión Térmica y Etiquetas</h1>
        <p>
          Motor ESC/POS con codificación PC858 (58mm/80mm), TCP 9100, Windows Print Spooler, cajón
          monedero y etiquetas EAN-13 / Code 128.
        </p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <section className="card no-print">
        <div className="card-head">
          <h2>Impresora térmica ESC/POS</h2>
          <div className="acciones-fila">
            <button type="button" className="btn btn-sm" onClick={() => void manejarPrueba()}>
              <Printer size={14} aria-hidden="true" /> Probar ticket
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void manejarCajon()}>
              Abrir cajón
            </button>
          </div>
        </div>

        <form className="acciones-fila" onSubmit={(e) => void manejarGuardar(e)}>
          <select
            aria-label="Tipo de conexión"
            value={cfg.tipo_conexion}
            onChange={(e) =>
              setCfg({ ...cfg, tipo_conexion: e.target.value as ConfigImpresora["tipo_conexion"] })
            }
          >
            <option value="navegador">Navegador / Sistema</option>
            <option value="tcp">Red TCP RAW (9100)</option>
            <option value="spooler">Windows Print Spooler</option>
          </select>
          <select
            aria-label="Ancho de papel"
            value={cfg.ancho_mm}
            onChange={(e) => setCfg({ ...cfg, ancho_mm: Number(e.target.value) })}
          >
            <option value={80}>80 mm (48 cols)</option>
            <option value={58}>58 mm (32 cols)</option>
          </select>
          {cfg.tipo_conexion === "tcp" && (
            <>
              <input
                type="text"
                placeholder="IP impresora"
                value={cfg.host_tcp}
                onChange={(e) => setCfg({ ...cfg, host_tcp: e.target.value })}
              />
              <input
                type="number"
                min={1}
                max={65535}
                value={cfg.puerto_tcp}
                onChange={(e) => setCfg({ ...cfg, puerto_tcp: Number(e.target.value) })}
              />
            </>
          )}
          {cfg.tipo_conexion === "spooler" && (
            <input
              type="text"
              placeholder="Nombre en Windows"
              value={cfg.nombre_spooler}
              onChange={(e) => setCfg({ ...cfg, nombre_spooler: e.target.value })}
            />
          )}
          <label className="chip">
            <input
              type="checkbox"
              checked={cfg.abrir_cajon_efectivo}
              onChange={(e) => setCfg({ ...cfg, abrir_cajon_efectivo: e.target.checked })}
            />{" "}
            Abrir cajón
          </label>
          <label className="chip">
            <input
              type="checkbox"
              checked={cfg.cortar_papel}
              onChange={(e) => setCfg({ ...cfg, cortar_papel: e.target.checked })}
            />{" "}
            Corte auto
          </label>
          <button type="submit" className="btn btn-primario">
            Guardar impresora
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-head no-print">
          <h2>
            <Barcode size={18} aria-hidden="true" /> Generador de etiquetas selectivas
          </h2>
          <button type="button" className="btn btn-sm" onClick={() => window.print()}>
            <Printer size={14} aria-hidden="true" /> Imprimir plancha
          </button>
        </div>

        <form className="acciones-fila no-print" onSubmit={(e) => void manejarGenerarEtiqueta(e)}>
          <select
            value={formato}
            onChange={(e) => setFormato(e.target.value as "ean13" | "code128")}
          >
            <option value="ean13">EAN-13</option>
            <option value="code128">Code 128B</option>
          </select>
          <input
            type="text"
            placeholder="Código"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            required
          />
          <input
            type="text"
            placeholder="Título etiqueta"
            value={tituloEtiq}
            onChange={(e) => setTituloEtiq(e.target.value)}
          />
          <input
            type="text"
            placeholder="Precio visible"
            value={precioEtiq}
            onChange={(e) => setPrecioEtiq(e.target.value)}
          />
          <input
            type="number"
            min={1}
            max={40}
            value={copiasEtiq}
            onChange={(e) => setCopiasEtiq(Number(e.target.value))}
          />
          <button type="submit" className="btn btn-primario">
            Generar vista previa
          </button>
        </form>

        {svg && (
          <div className="etiquetas-grid" style={{ marginTop: 16 }}>
            {Array.from({ length: Math.max(1, Math.min(40, copiasEtiq)) }).map((_, idx) => (
              <div key={idx} className="etiqueta-card">
                <strong>{tituloEtiq}</strong>
                <span>{precioEtiq}</span>
                <div dangerouslySetInnerHTML={{ __html: svg }} />
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
