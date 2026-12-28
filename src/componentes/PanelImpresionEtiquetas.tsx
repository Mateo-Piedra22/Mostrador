import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Barcode, Plus, Printer, Trash2 } from "lucide-react";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { listarProductosCatalogo, type ProductoCatalogo } from "../lib/catalogo";
import { formatearCentavosEs, parsearEnteroNoNegativo } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import {
  abrirCajonDinero,
  generarEtiquetaGeometria,
  guardarConfigImpresora,
  imprimirTicketPrueba,
  listarImpresorasSistema,
  obtenerConfigImpresora,
  type ConfigImpresora,
  type GeometriaEtiqueta,
  type InfoImpresora,
} from "../lib/reportes_impresion";

interface EtiquetaEnLote {
  id: string;
  titulo: string;
  precioTexto: string;
  codigo: string;
  formato: "ean13" | "code128";
  copias: number;
  geometria: GeometriaEtiqueta;
}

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
    codepage_escpos: 19,
  });
  const [impresoras, setImpresoras] = useState<InfoImpresora[]>([]);
  const [catalogo, setCatalogo] = useState<ProductoCatalogo[]>([]);
  const [busquedaProd, setBusquedaProd] = useState("");
  const [lote, setLote] = useState<EtiquetaEnLote[]>([]);

  // Alta manual opcional
  const [formato, setFormato] = useState<"ean13" | "code128">("ean13");
  const [codigo, setCodigo] = useState("");
  const [tituloEtiq, setTituloEtiq] = useState("");
  const [precioEtiq, setPrecioEtiq] = useState("");
  const [copiasEtiq, setCopiasEtiq] = useState(2);

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [actual, imps] = await Promise.all([
        obtenerConfigImpresora(),
        listarImpresorasSistema().catch(() => []),
      ]);
      setCfg(actual);
      setImpresoras(imps);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo leer la configuración de impresora."),
      });
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    let activo = true;
    const timer = window.setTimeout(() => {
      void listarProductosCatalogo(busquedaProd, null, true, false, 12, 0)
        .then((pag) => {
          if (activo) setCatalogo(pag.items);
        })
        .catch(() => {
          if (activo) setCatalogo([]);
        });
    }, 180);
    return () => {
      activo = false;
      window.clearTimeout(timer);
    };
  }, [busquedaProd]);

  async function manejarGuardar(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const saved = await guardarConfigImpresora(cfg);
      setCfg(saved);
      setMensaje({ tipo: "ok", texto: "Configuración térmica guardada." });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la impresora."),
      });
    }
  }

  async function manejarPrueba() {
    setMensaje(null);
    try {
      const res = await imprimirTicketPrueba();
      setMensaje({ tipo: "ok", texto: res });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error enviando ticket de prueba."),
      });
    }
  }

  async function manejarCajon() {
    setMensaje(null);
    try {
      const res = await abrirCajonDinero();
      setMensaje({ tipo: "ok", texto: res });
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "Error abriendo cajón de dinero."),
      });
    }
  }

  async function agregarProductoAlLote(p: ProductoCatalogo) {
    setMensaje(null);
    const cod = (p.codigo_principal || p.sku).trim();
    if (!cod) {
      setMensaje({ tipo: "err", texto: `El producto ${p.nombre} no tiene código ni SKU.` });
      return;
    }
    const fmt: "ean13" | "code128" = /^\d{12,13}$/.test(cod) ? "ean13" : "code128";
    try {
      const geo = await generarEtiquetaGeometria(fmt, cod);
      setLote((prev) => [
        ...prev,
        {
          id: `${p.id}-${Date.now()}`,
          titulo: p.nombre,
          precioTexto: formatearCentavosEs(p.precio_centavos),
          codigo: cod,
          formato: fmt,
          copias: 2,
          geometria: geo,
        },
      ]);
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, `No se pudo generar código para ${p.nombre}.`),
      });
    }
  }

  async function manejarAgregarManual(ev: FormEvent) {
    ev.preventDefault();
    setMensaje(null);
    try {
      const geo = await generarEtiquetaGeometria(formato, codigo);
      setLote((prev) => [
        ...prev,
        {
          id: `manual-${Date.now()}`,
          titulo: tituloEtiq || codigo,
          precioTexto: precioEtiq,
          codigo,
          formato,
          copias: copiasEtiq,
          geometria: geo,
        },
      ]);
      setCodigo("");
      setTituloEtiq("");
      setPrecioEtiq("");
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar el código de barras."),
      });
    }
  }

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Impresión Térmica y Etiquetas</h1>
        <p>
          Impresoras térmicas locales o de red, cajón de dinero y planchas de etiquetas con
          productos reales del catálogo.
        </p>
      </div>

      {mensaje && (
        <div className={`alerta ${mensaje.tipo}`} role={mensaje.tipo === "err" ? "alert" : "status"}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      <section className="card no-print">
        <div className="card-head">
          <h2>Impresora térmica</h2>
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
            <option value="tcp">Impresora de red (TCP 9100)</option>
            <option value="spooler">Impresora local (Windows)</option>
          </select>
          <select
            aria-label="Ancho de papel"
            value={cfg.ancho_mm}
            onChange={(e) =>
              setCfg({ ...cfg, ancho_mm: parsearEnteroNoNegativo(e.target.value, 80) ?? 80 })
            }
          >
            <option value={80}>80 mm (48 cols)</option>
            <option value={58}>58 mm (32 cols)</option>
          </select>
          {cfg.tipo_conexion === "tcp" && (
            <>
              <input
                type="text"
                placeholder="IP impresora"
                aria-label="IP de impresora TCP"
                spellCheck={false}
                value={cfg.host_tcp}
                onChange={(e) => setCfg({ ...cfg, host_tcp: e.target.value })}
              />
              <input
                type="number"
                min={1}
                max={65535}
                aria-label="Puerto TCP"
                value={cfg.puerto_tcp}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    puerto_tcp: parsearEnteroNoNegativo(e.target.value, 65535) ?? 9100,
                  })
                }
              />
            </>
          )}
          {cfg.tipo_conexion === "spooler" &&
            (impresoras.length > 0 ? (
              <select
                aria-label="Impresora de Windows"
                value={cfg.nombre_spooler}
                onChange={(e) => setCfg({ ...cfg, nombre_spooler: e.target.value })}
              >
                <option value="">Seleccionar impresora…</option>
                {impresoras.map((im) => (
                  <option key={im.nombre} value={im.nombre}>
                    {im.nombre}
                    {im.predeterminada ? " (Predeterminada)" : ""}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Nombre en Windows"
                aria-label="Nombre de impresora en Windows"
                value={cfg.nombre_spooler}
                onChange={(e) => setCfg({ ...cfg, nombre_spooler: e.target.value })}
              />
            ))}
          <input
            type="number"
            min={0}
            max={255}
            aria-label="Tabla de caracteres"
            title="Tabla de caracteres (19 recomendado para español)"
            value={cfg.codepage_escpos ?? 19}
            style={{ width: 84 }}
            onChange={(e) =>
              setCfg({
                ...cfg,
                codepage_escpos: parsearEnteroNoNegativo(e.target.value, 255) ?? 19,
              })
            }
          />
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

      <section className="card no-print form-stack">
        <h2>Seleccionar productos del catálogo</h2>
        <input
          type="search"
          aria-label="Buscar producto para etiquetar"
          placeholder="Buscar por nombre, SKU o código de barras…"
          value={busquedaProd}
          onChange={(e) => setBusquedaProd(e.target.value)}
        />
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Productos para etiquetar">
          <table className="data">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Producto</th>
                <th>Código</th>
                <th>Precio vigente</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {catalogo.length === 0 ? (
                <tr>
                  <td colSpan={5} className="texto-suave">
                    Sin productos coincidentes. Podés cargar una etiqueta manual abajo.
                  </td>
                </tr>
              ) : (
                catalogo.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.sku}</td>
                    <td dir="auto">{p.nombre}</td>
                    <td className="mono">{p.codigo_principal || "—"}</td>
                    <td className="mono">{formatearCentavosEs(p.precio_centavos)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void agregarProductoAlLote(p)}
                      >
                        <Plus size={14} aria-hidden="true" /> Agregar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card form-stack">
        <div className="card-head no-print">
          <h2>
            <Barcode size={18} aria-hidden="true" /> Generador de etiquetas selectivas ({lote.reduce((a, b) => a + b.copias, 0)})
          </h2>
          <div className="acciones-fila">
            {lote.length > 0 && (
              <button type="button" className="btn btn-sm" onClick={() => setLote([])}>
                Vaciar lote
              </button>
            )}
            <button
              type="button"
              className="btn btn-primario btn-sm"
              disabled={lote.length === 0}
              onClick={() => imprimirConModo("etiquetas-a4")}
            >
              <Printer size={14} aria-hidden="true" /> Imprimir plancha A4
            </button>
          </div>
        </div>

        <form className="acciones-fila no-print" onSubmit={(e) => void manejarAgregarManual(e)}>
          <select
            aria-label="Formato de código de barras manual"
            value={formato}
            onChange={(e) => setFormato(e.target.value as "ean13" | "code128")}
          >
            <option value="ean13">EAN-13</option>
            <option value="code128">Code 128B</option>
          </select>
          <input
            type="text"
            placeholder="Código manual"
            aria-label="Código a codificar"
            spellCheck={false}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            required
          />
          <input
            type="text"
            placeholder="Título etiqueta"
            aria-label="Título de la etiqueta"
            value={tituloEtiq}
            onChange={(e) => setTituloEtiq(e.target.value)}
          />
          <input
            type="text"
            placeholder="Precio visible (opcional)"
            aria-label="Precio visible en la etiqueta"
            value={precioEtiq}
            onChange={(e) => setPrecioEtiq(e.target.value)}
          />
          <input
            type="number"
            min={1}
            max={40}
            aria-label="Cantidad de copias"
            value={copiasEtiq}
            onChange={(e) =>
              setCopiasEtiq(Math.max(1, parsearEnteroNoNegativo(e.target.value, 40) ?? 1))
            }
          />
          <button type="submit" className="btn btn-sm">
            Agregar manual
          </button>
        </form>

        {lote.length > 0 && (
          <div className="table-wrap no-print" tabIndex={0} role="region" aria-label="Lote de etiquetas">
            <table className="data">
              <thead>
                <tr>
                  <th>Título</th>
                  <th>Código</th>
                  <th>Precio</th>
                  <th>Copias</th>
                  <th>Quitar</th>
                </tr>
              </thead>
              <tbody>
                {lote.map((item) => (
                  <tr key={item.id}>
                    <td>{item.titulo}</td>
                    <td className="mono">{item.codigo}</td>
                    <td className="mono">{item.precioTexto || "—"}</td>
                    <td>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        aria-label={`Copias para ${item.titulo}`}
                        value={item.copias}
                        style={{ width: 72 }}
                        onChange={(e) => {
                          const n = Math.max(1, parsearEnteroNoNegativo(e.target.value, 40) ?? 1);
                          setLote((prev) =>
                            prev.map((x) => (x.id === item.id ? { ...x, copias: n } : x)),
                          );
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Quitar ${item.titulo}`}
                        onClick={() => setLote((prev) => prev.filter((x) => x.id !== item.id))}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {lote.length > 0 && (
          <div className="etiquetas-grid" style={{ marginTop: 12 }}>
            {lote.flatMap((item) =>
              Array.from({ length: Math.max(1, Math.min(40, item.copias)) }).map((_, idx) => (
                <div key={`${item.id}-${idx}`} className="etiqueta-card">
                  <strong dir="auto">{item.titulo}</strong>
                  {item.precioTexto && <span>{item.precioTexto}</span>}
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox={`0 0 ${item.geometria.width} ${item.geometria.height}`}
                    width={item.geometria.width}
                    height={item.geometria.height}
                    role="img"
                    aria-label={item.geometria.aria_label}
                  >
                    <rect
                      width={item.geometria.width}
                      height={item.geometria.height}
                      fill="var(--paper-pure-bg)"
                    />
                    <g fill="var(--paper-pure-ink)">
                      {item.geometria.bars.map((barra, bIdx) => (
                        <rect
                          key={bIdx}
                          x={barra.x}
                          y={barra.y}
                          width={barra.width}
                          height={barra.height}
                        />
                      ))}
                    </g>
                    <text
                      x={item.geometria.text_x}
                      y={item.geometria.text_y}
                      fontFamily="monospace"
                      fontSize={item.geometria.font_size}
                      textAnchor="middle"
                      fill="var(--paper-pure-ink)"
                    >
                      {item.geometria.text}
                    </text>
                  </svg>
                </div>
              )),
            )}
          </div>
        )}
      </section>
    </div>
  );
}
