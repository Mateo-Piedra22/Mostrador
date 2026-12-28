import { useEffect, useState, type FormEvent } from "react";
import { Barcode, Plus, Printer, Trash2 } from "lucide-react";
import { FormularioImpresora } from "./compartidos/FormularioImpresora";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { useSesion } from "../lib/ContextoSesion";
import {
  listarProductosCatalogo,
  resolverCodigoBarrasPos,
  type ProductoCatalogo,
} from "../lib/catalogo";
import { formatearCentavosEs, parsearEnteroNoNegativo } from "../lib/dinero";
import {
  parsearCodigoEscaner,
  reproducirBeepEscaner,
  useEscanerHidGlobal,
} from "../lib/escanerHid";
import { useConfigEscanerHid } from "../lib/escaner_movil";
import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";
import {
  generarEtiquetaGeometria,
  type GeometriaEtiqueta,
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
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");
  const puedeImprimir = puede("prints.manage") || puedeConfig;
  const cfgHid = useConfigEscanerHid();
  const [catalogo, setCatalogo] = useState<ProductoCatalogo[]>([]);
  const [busquedaProd, setBusquedaProd] = useState("");
  const [lote, setLote] = useState<EtiquetaEnLote[]>([]);

  // Alta manual opcional
  const [formato, setFormato] = useState<"ean13" | "code128">("ean13");
  const [codigo, setCodigo] = useState("");
  const [tituloEtiq, setTituloEtiq] = useState("");
  const [precioEtiq, setPrecioEtiq] = useState("");
  const [copiasEtiqTexto, setCopiasEtiqTexto] = useState("2");
  const [copiasBorrador, setCopiasBorrador] = useState<Record<string, string>>({});

  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  useEffect(() => {
    let activo = true;
    const timer = window.setTimeout(() => {
      void listarProductosCatalogo(busquedaProd, null, true, false, 12, 0)
        .then((pag) => {
          if (activo) setCatalogo(pag.items);
        })
        .catch((err) => {
          if (activo) {
            setCatalogo([]);
            setMensaje({
              tipo: "err",
              texto: extraerMensajeError(err, "No se pudo buscar productos para etiquetar."),
            });
          }
        });
    }, 180);
    return () => {
      activo = false;
      window.clearTimeout(timer);
    };
  }, [busquedaProd]);

  async function manejarEscaneoEtiqueta(raw: string) {
    if (!enEntornoTauri()) return;
    const parsed = parsearCodigoEscaner(raw);
    const codBuscar =
      parsed.tipo === "gs1" ? (parsed.gtin ?? parsed.raw) : parsed.tipo === "codigo" ? parsed.codigo : parsed.raw;
    try {
      const res = await resolverCodigoBarrasPos(codBuscar);
      const cod = (res?.sku || codBuscar).trim();
      const titulo = res ? res.nombre : cod;
      const precioTxt = res ? formatearCentavosEs(res.precio_centavos) : "";
      const fmt: "ean13" | "code128" = /^\d{12,13}$/.test(codBuscar) ? "ean13" : "code128";
      const codGeo = fmt === "ean13" ? codBuscar : cod;
      const geo = await generarEtiquetaGeometria(fmt, codGeo);
      setLote((prev) => {
        const idx = prev.findIndex((it) => it.codigo === codGeo);
        if (idx >= 0) {
          return prev.map((it, i) =>
            i === idx ? { ...it, copias: Math.min(40, it.copias + 1) } : it,
          );
        }
        return [
          ...prev,
          {
            id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            titulo,
            precioTexto: precioTxt,
            codigo: codGeo,
            formato: fmt,
            copias: 1,
            geometria: geo,
          },
        ];
      });
      reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
      setMensaje({ tipo: "ok", texto: `Etiqueta sumada: ${titulo}.` });
    } catch (err) {
      reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, `No se pudo generar la etiqueta para “${codBuscar}”.`),
      });
    }
  }

  useEscanerHidGlobal(
    (cod) => {
      void manejarEscaneoEtiqueta(cod);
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
    const copiasParsed = parsearEnteroNoNegativo(copiasEtiqTexto, 40);
    if (copiasParsed === null || copiasParsed < 1) {
      setMensaje({ tipo: "err", texto: "Ingresá una cantidad de copias entre 1 y 40." });
      return;
    }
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
          copias: copiasParsed,
          geometria: geo,
        },
      ]);
      setCodigo("");
      setTituloEtiq("");
      setPrecioEtiq("");
      setCopiasEtiqTexto("2");
    } catch (err) {
      setMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo generar el código de barras."),
      });
    }
  }

  function confirmarCopiasFila(itemId: string) {
    const crudo = copiasBorrador[itemId];
    if (crudo === undefined) return;
    const parsed = parsearEnteroNoNegativo(crudo, 40);
    const copiasValidas = parsed !== null && parsed >= 1 ? parsed : 1;
    setLote((prev) =>
      prev.map((x) => (x.id === itemId ? { ...x, copias: copiasValidas } : x)),
    );
    setCopiasBorrador((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([clave]) => clave !== itemId)),
    );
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
        <AvisoEnLinea tono={mensaje.tipo} descartable onDescartar={() => setMensaje(null)}>
          {mensaje.texto}
        </AvisoEnLinea>
      )}

      <FormularioImpresora
        puedeImprimir={puedeImprimir}
        puedeConfig={puedeConfig}
        ocultarEnImpresion
      />

      <div className="panel-dos-columnas">
      <div className="form-stack">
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

        <form className="form-grid no-print" onSubmit={(e) => void manejarAgregarManual(e)}>
          <div className="campo" style={{ minWidth: 0 }}>
            <select
              aria-label="Formato de código de barras manual"
              value={formato}
              onChange={(e) => setFormato(e.target.value as "ean13" | "code128")}
            >
              <option value="ean13">EAN-13</option>
              <option value="code128">Code 128B</option>
            </select>
          </div>
          <div className="campo" style={{ minWidth: 0 }}>
            <input
              type="text"
              placeholder="Código manual"
              aria-label="Código a codificar"
              spellCheck={false}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              required
            />
          </div>
          <div className="campo" style={{ minWidth: 0 }}>
            <input
              type="text"
              placeholder="Título etiqueta"
              aria-label="Título de la etiqueta"
              value={tituloEtiq}
              onChange={(e) => setTituloEtiq(e.target.value)}
            />
          </div>
          <div className="campo" style={{ minWidth: 0 }}>
            <input
              type="text"
              placeholder="Precio visible (opcional)"
              aria-label="Precio visible en la etiqueta"
              value={precioEtiq}
              onChange={(e) => setPrecioEtiq(e.target.value)}
            />
          </div>
          <div className="campo" style={{ minWidth: 0 }}>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Cantidad de copias"
              value={copiasEtiqTexto}
              onChange={(e) => setCopiasEtiqTexto(e.target.value)}
              onBlur={() => {
                const parsed = parsearEnteroNoNegativo(copiasEtiqTexto, 40);
                setCopiasEtiqTexto(String(parsed !== null && parsed >= 1 ? parsed : 1));
              }}
            />
          </div>
          <div className="campo" style={{ minWidth: 0, justifyContent: "flex-end" }}>
            <button type="submit" className="btn btn-sm">
              Agregar manual
            </button>
          </div>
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
                        type="text"
                        inputMode="numeric"
                        aria-label={`Copias para ${item.titulo}`}
                        value={copiasBorrador[item.id] ?? String(item.copias)}
                        style={{ width: 72 }}
                        onChange={(e) => {
                          const valor = e.target.value;
                          setCopiasBorrador((prev) => ({ ...prev, [item.id]: valor }));
                        }}
                        onBlur={() => confirmarCopiasFila(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            confirmarCopiasFila(item.id);
                          }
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

      </section>
      </div>

      <section className="card form-stack">
        <div className="card-head">
          <h2>Vista previa de etiquetas</h2>
          <span className="chip info mono">
            {lote.reduce((a, b) => a + b.copias, 0)} copias
          </span>
        </div>
        {lote.length > 0 ? (
          <div className="etiquetas-preview-scroll">
            <div className="etiquetas-grid">
            {lote.flatMap((item) =>
              Array.from({ length: Math.max(1, Math.min(40, item.copias)) }).map((_, idx) => (
                <div key={`${item.id}-${idx}`} className="etiqueta-card" style={{ minWidth: 0 }}>
                  <strong dir="auto">{item.titulo}</strong>
                  {item.precioTexto && <span>{item.precioTexto}</span>}
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox={`0 0 ${item.geometria.width} ${item.geometria.height}`}
                    width={item.geometria.width}
                    height={item.geometria.height}
                    style={{ maxWidth: "100%", height: "auto" }}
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
          </div>
        ) : (
          <p className="texto-suave">
            Agregá productos del catálogo o etiquetas manuales para ver la plancha acá.
          </p>
        )}
      </section>
      </div>
    </div>
  );
}
