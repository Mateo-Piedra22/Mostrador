import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Barcode, Plus, Printer, Trash2 } from "lucide-react";
import { FormularioImpresora } from "./compartidos/FormularioImpresora";
import { imprimirConModo } from "./comprobantes/ComprobanteImprimible";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { Skeleton } from "./ui/Skeleton";
import { TablaDatos } from "./ui/TablaDatos";
import { obtenerIdPanelTab, obtenerIdTab, TabPanel, Tabs } from "./ui/Tabs";
import { useSesion } from "../lib/ContextoSesion";
import { notificar } from "../lib/avisos";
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

type TabEtiquetas = "etiquetas" | "impresora";

/** Tamaño de página alineado al contrato de `listar_productos_catalogo` (tope backend: 500). */
const LIMITE_PAGINA_ETIQUETAS = 50;
const MAX_CATALOGO_ETIQUETAS = 500;
const MAX_COPIAS_ETIQUETA = 40;
const MAX_TOTAL_LOTE_ETIQUETAS = 400;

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
  const tabsId = useId();
  const { puede } = useSesion();
  const puedeConfig = puede("config.manage");
  const puedeImprimir = puede("prints.manage") || puedeConfig;
  const cfgHid = useConfigEscanerHid();

  const [tab, setTab] = useState<TabEtiquetas>("etiquetas");
  const [cargandoInicial, setCargandoInicial] = useState(true);
  const [catalogo, setCatalogo] = useState<ProductoCatalogo[]>([]);
  const [totalCatalogo, setTotalCatalogo] = useState(0);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [busquedaProd, setBusquedaProd] = useState("");
  const [lote, setLote] = useState<EtiquetaEnLote[]>([]);
  const seqBusquedaRef = useRef(0);

  function avisarError(texto: string) {
    notificar({ id: "etiquetas-error", tono: "error", texto });
  }

  function avisarExito(texto: string) {
    notificar({ id: "etiquetas-exito", tono: "exito", texto });
  }

  // Alta manual opcional
  const [formato, setFormato] = useState<"ean13" | "code128">("ean13");
  const [codigo, setCodigo] = useState("");
  const [tituloEtiq, setTituloEtiq] = useState("");
  const [precioEtiq, setPrecioEtiq] = useState("");
  const [copiasEtiqTexto, setCopiasEtiqTexto] = useState("2");
  const [copiasBorrador, setCopiasBorrador] = useState<Record<string, string>>({});

  useEffect(() => {
    let activo = true;
    const seq = ++seqBusquedaRef.current;
    const timer = window.setTimeout(() => {
      void listarProductosCatalogo(
        busquedaProd,
        null,
        true,
        false,
        LIMITE_PAGINA_ETIQUETAS,
        0,
      )
        .then((pag) => {
          if (activo && seqBusquedaRef.current === seq) {
            setCatalogo(pag.items);
            setTotalCatalogo(pag.total);
            setCargandoInicial(false);
          }
        })
        .catch((err) => {
          if (activo && seqBusquedaRef.current === seq) {
            setCatalogo([]);
            setTotalCatalogo(0);
            setCargandoInicial(false);
            avisarError(extraerMensajeError(err, "No se pudo buscar productos para etiquetar."));
          }
        });
    }, 180);
    return () => {
      activo = false;
      window.clearTimeout(timer);
    };
  }, [busquedaProd]);

  async function manejarCargarMas() {
    if (cargandoMas || catalogo.length >= totalCatalogo) return;
    const seq = seqBusquedaRef.current;
    setCargandoMas(true);
    try {
      const pag = await listarProductosCatalogo(
        busquedaProd,
        null,
        true,
        false,
        LIMITE_PAGINA_ETIQUETAS,
        catalogo.length,
      );
      if (seqBusquedaRef.current !== seq) return;
      setCatalogo((prev) => {
        const ids = new Set(prev.map((p) => p.id));
        return [...prev, ...pag.items.filter((p) => !ids.has(p.id))];
      });
      setTotalCatalogo(pag.total);
    } catch (err) {
      if (seqBusquedaRef.current === seq) {
        avisarError(extraerMensajeError(err, "No se pudieron cargar más productos."));
      }
    } finally {
      setCargandoMas(false);
    }
  }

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
        const totalPrev = prev.reduce((a, b) => a + b.copias, 0);
        if (totalPrev >= MAX_TOTAL_LOTE_ETIQUETAS) {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          avisarError(`El lote llegó al tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas. Imprimí o vaciá el lote antes de sumar más.`);
          return prev;
        }
        const idx = prev.findIndex((it) => it.codigo === codGeo);
        if (idx >= 0) {
          return prev.map((it, i) =>
            i === idx ? { ...it, copias: Math.min(MAX_COPIAS_ETIQUETA, it.copias + 1) } : it,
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
      avisarExito(`Etiqueta sumada: ${titulo}.`);
    } catch (err) {
      reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
      avisarError(extraerMensajeError(err, `No se pudo generar la etiqueta para “${codBuscar}”.`));
    }
  }

  useEscanerHidGlobal(
    (cod) => {
      void manejarEscaneoEtiqueta(cod);
    },
    {
      activo: tab === "etiquetas",
      prefijo: cfgHid.prefijo,
      sufijo: cfgHid.sufijo,
      terminador: cfgHid.terminador,
      maxIntervaloMs: cfgHid.tolerancia_ms,
      usarMapaUs: cfgHid.usar_mapa_us,
    },
  );

  async function agregarProductoAlLote(p: ProductoCatalogo) {
    const cod = (p.codigo_principal || p.sku).trim();
    if (!cod) {
      avisarError(`El producto ${p.nombre} no tiene código ni SKU.`);
      return;
    }
    const fmt: "ean13" | "code128" = /^\d{12,13}$/.test(cod) ? "ean13" : "code128";
    const existente = lote.find((it) => it.codigo === cod);
    const totalActual = lote.reduce((a, b) => a + b.copias, 0);
    if (existente) {
      if (existente.copias >= MAX_COPIAS_ETIQUETA) {
        avisarError(`“${existente.titulo}” ya tiene el máximo de ${MAX_COPIAS_ETIQUETA} copias.`);
        return;
      }
      if (totalActual >= MAX_TOTAL_LOTE_ETIQUETAS) {
        avisarError(`El lote llegó al tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
        return;
      }
      setLote((prev) =>
        prev.map((it) =>
          it.codigo === cod ? { ...it, copias: Math.min(MAX_COPIAS_ETIQUETA, it.copias + 1) } : it,
        ),
      );
      avisarExito(`Se sumó 1 copia de “${existente.titulo}” (${existente.copias + 1}).`);
      return;
    }
    if (totalActual + 2 > MAX_TOTAL_LOTE_ETIQUETAS) {
      avisarError(`El lote llegó al tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
      return;
    }
    try {
      const geo = await generarEtiquetaGeometria(fmt, cod);
      setLote((prev) => {
        const totalPrev = prev.reduce((a, b) => a + b.copias, 0);
        const idxPrev = prev.findIndex((it) => it.codigo === cod);
        if (idxPrev >= 0) {
          const itemPrev = prev[idxPrev];
          if (!itemPrev || itemPrev.copias >= MAX_COPIAS_ETIQUETA) {
            avisarError(`“${itemPrev?.titulo ?? p.nombre}” ya tiene el máximo de ${MAX_COPIAS_ETIQUETA} copias.`);
            return prev;
          }
          if (totalPrev >= MAX_TOTAL_LOTE_ETIQUETAS) {
            avisarError(`El lote llegó al tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
            return prev;
          }
          avisarExito(`Se sumó 1 copia de “${itemPrev.titulo}” (${itemPrev.copias + 1}).`);
          return prev.map((it, i) =>
            i === idxPrev ? { ...it, copias: Math.min(MAX_COPIAS_ETIQUETA, it.copias + 1) } : it,
          );
        }
        if (totalPrev + 2 > MAX_TOTAL_LOTE_ETIQUETAS) {
          avisarError(`El lote llegó al tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
          return prev;
        }
        return [
          ...prev,
          {
            id: `${p.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            titulo: p.nombre,
            precioTexto: formatearCentavosEs(p.precio_centavos),
            codigo: cod,
            formato: fmt,
            copias: 2,
            geometria: geo,
          },
        ];
      });
    } catch (err) {
      avisarError(extraerMensajeError(err, `No se pudo generar código para ${p.nombre}.`));
    }
  }

  async function manejarAgregarManual(ev: FormEvent) {
    ev.preventDefault();
    const copiasParsed = parsearEnteroNoNegativo(copiasEtiqTexto, MAX_COPIAS_ETIQUETA);
    if (copiasParsed === null || copiasParsed < 1) {
      avisarError(`Ingresá una cantidad de copias entre 1 y ${MAX_COPIAS_ETIQUETA}.`);
      return;
    }
    const totalActual = lote.reduce((a, b) => a + b.copias, 0);
    if (totalActual + copiasParsed > MAX_TOTAL_LOTE_ETIQUETAS) {
      avisarError(`El lote superaría el tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
      return;
    }
    try {
      const geo = await generarEtiquetaGeometria(formato, codigo);
      setLote((prev) => [
        ...prev,
        {
          id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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
      avisarError(extraerMensajeError(err, "No se pudo generar el código de barras."));
    }
  }

  function confirmarCopiasFila(itemId: string) {
    const crudo = copiasBorrador[itemId];
    if (crudo === undefined) return;
    const rawNum = parsearEnteroNoNegativo(crudo, 100_000);
    let copiasValidas: number;
    if (rawNum === null || rawNum < 1) {
      copiasValidas = 1;
      avisarError(`Ingresá una cantidad de copias entre 1 y ${MAX_COPIAS_ETIQUETA}.`);
    } else if (rawNum > MAX_COPIAS_ETIQUETA) {
      copiasValidas = MAX_COPIAS_ETIQUETA;
      avisarError(`Se limitó a ${MAX_COPIAS_ETIQUETA} copias por etiqueta.`);
    } else {
      copiasValidas = rawNum;
    }
    const actual = lote.find((x) => x.id === itemId);
    const totalSinEsta = lote.reduce((a, b) => a + (b.id === itemId ? 0 : b.copias), 0);
    if (actual && totalSinEsta + copiasValidas > MAX_TOTAL_LOTE_ETIQUETAS) {
      copiasValidas = Math.max(1, MAX_TOTAL_LOTE_ETIQUETAS - totalSinEsta);
      avisarError(`Se limitó a ${copiasValidas} copias para no superar el tope de ${MAX_TOTAL_LOTE_ETIQUETAS} etiquetas.`);
    }
    setLote((prev) =>
      prev.map((x) => (x.id === itemId ? { ...x, copias: copiasValidas } : x)),
    );
    setCopiasBorrador((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([clave]) => clave !== itemId)),
    );
  }

  const totalCopias = lote.reduce((a, b) => a + b.copias, 0);

  return (
    <div className="form-stack">
      <PageHeader
        className="no-print"
        titulo="Impresión Térmica y Etiquetas"
        subtitulo="Planchas de etiquetas con códigos reales del catálogo, impresoras térmicas y cajón de dinero."
      />

      <Tabs<TabEtiquetas>
        ariaLabel="Secciones de impresión y etiquetas"
        baseId={tabsId}
        conPanel
        activa={tab}
        onChange={setTab}
        tabs={[
          {
            id: "etiquetas",
            etiqueta: totalCopias > 0 ? `Etiquetas (${totalCopias})` : "Etiquetas",
            icono: <Barcode size={14} aria-hidden="true" />,
          },
          {
            id: "impresora",
            etiqueta: "Impresora y cajón",
            icono: <Printer size={14} aria-hidden="true" />,
          },
        ]}
      />

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "etiquetas")}
        labelledBy={obtenerIdTab(tabsId, "etiquetas")}
        oculto={tab !== "etiquetas"}
      >
        <div className="grid-12">
          <div className="col-span-7 form-stack no-print">
            <SeccionCard
              titulo="Seleccionar productos del catálogo"
              className="no-print"
            >
              <input
                type="search"
                aria-label="Buscar producto para etiquetar"
                placeholder="Buscar por nombre, SKU o código de barras…"
                value={busquedaProd}
                onChange={(e) => setBusquedaProd(e.target.value)}
              />
              {cargandoInicial ? (
                <Skeleton filas={4} />
              ) : (
              <TablaDatos
                ariaLabel="Productos para etiquetar"
                filas={catalogo}
                obtenerClave={(p) => p.id}
                vacio="Sin productos coincidentes. Podés cargar una etiqueta manual abajo."
                columnas={[
                  { clave: "sku", titulo: "SKU", tipo: "codigo", render: (p) => p.sku },
                  {
                    clave: "nombre",
                    titulo: "Producto",
                    render: (p) => <span dir="auto">{p.nombre}</span>,
                  },
                  {
                    clave: "codigo",
                    titulo: "Código",
                    tipo: "codigo",
                    ocultarEnMovil: true,
                    render: (p) => p.codigo_principal || "—",
                  },
                  {
                    clave: "precio",
                    titulo: "Precio vigente",
                    tipo: "numero",
                    render: (p) => formatearCentavosEs(p.precio_centavos),
                  },
                  {
                    clave: "accion",
                    titulo: "Acción",
                    tipo: "acciones",
                    render: (p) => (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void agregarProductoAlLote(p)}
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>Agregar</span>
                      </button>
                    ),
                  },
                ]}
              />
              )}
              {totalCatalogo > 0 && (
                <div className="acciones-fila justify-between">
                  <small className="texto-suave">
                    Mostrando {catalogo.length} de {totalCatalogo}{" "}
                    {totalCatalogo === 1 ? "producto" : "productos"}
                    {totalCatalogo > MAX_CATALOGO_ETIQUETAS
                      ? " (refiná la búsqueda para ubicar más resultados)"
                      : ""}
                    .
                  </small>
                  {catalogo.length < totalCatalogo && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={cargandoMas}
                      onClick={() => void manejarCargarMas()}
                    >
                      {cargandoMas ? "Cargando…" : "Cargar más"}
                    </button>
                  )}
                </div>
              )}
            </SeccionCard>

            <SeccionCard
              titulo={`Generador de etiquetas selectivas (${totalCopias})`}
              acciones={
                <div className="acciones-fila no-print">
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
                    <Printer size={14} aria-hidden="true" />
                    <span>Imprimir plancha A4</span>
                  </button>
                </div>
              }
            >
              <form
                className="form-grid-3 no-print"
                onSubmit={(e) => void manejarAgregarManual(e)}
              >
                <div className="campo">
                  <label htmlFor="etiq-formato">Formato</label>
                  <select
                    id="etiq-formato"
                    value={formato}
                    onChange={(e) => setFormato(e.target.value as "ean13" | "code128")}
                  >
                    <option value="ean13">EAN-13</option>
                    <option value="code128">Code 128B</option>
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="etiq-codigo">Código a codificar</label>
                  <input
                    id="etiq-codigo"
                    type="text"
                    className="mono"
                    placeholder="7790001000011"
                    spellCheck={false}
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    required
                  />
                </div>
                <div className="campo">
                  <label htmlFor="etiq-titulo">Título de la etiqueta</label>
                  <input
                    id="etiq-titulo"
                    type="text"
                    placeholder="Etiqueta manual"
                    value={tituloEtiq}
                    onChange={(e) => setTituloEtiq(e.target.value)}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="etiq-precio">Precio visible</label>
                  <input
                    id="etiq-precio"
                    type="text"
                    placeholder="Opcional"
                    value={precioEtiq}
                    onChange={(e) => setPrecioEtiq(e.target.value)}
                  />
                </div>
                <div className="campo">
                  <label htmlFor="etiq-copias">Copias (1–40)</label>
                  <input
                    id="etiq-copias"
                    type="text"
                    inputMode="numeric"
                    value={copiasEtiqTexto}
                    onChange={(e) => setCopiasEtiqTexto(e.target.value)}
                    onBlur={() => {
                      const rawNum = parsearEnteroNoNegativo(copiasEtiqTexto, 100_000);
                      if (rawNum === null || rawNum < 1) {
                        setCopiasEtiqTexto("1");
                      } else if (rawNum > MAX_COPIAS_ETIQUETA) {
                        setCopiasEtiqTexto(String(MAX_COPIAS_ETIQUETA));
                        avisarError(`El máximo por etiqueta es ${MAX_COPIAS_ETIQUETA} copias.`);
                      } else {
                        setCopiasEtiqTexto(String(rawNum));
                      }
                    }}
                  />
                </div>
                <div className="campo">
                  <button id="etiq-agregar-btn" type="submit" className="btn">
                    <Plus size={15} aria-hidden="true" />
                    <span>Agregar manual</span>
                  </button>
                </div>
              </form>

              {lote.length > 0 && (
                <div className="no-print">
                  <TablaDatos
                    ariaLabel="Lote de etiquetas"
                    filas={lote}
                    obtenerClave={(item) => item.id}
                    vacio="El lote está vacío."
                    columnas={[
                      {
                        clave: "titulo",
                        titulo: "Título",
                        render: (item) => <span dir="auto">{item.titulo}</span>,
                      },
                      {
                        clave: "codigo",
                        titulo: "Código",
                        tipo: "codigo",
                        render: (item) => item.codigo,
                      },
                      {
                        clave: "precio",
                        titulo: "Precio",
                        tipo: "numero",
                        render: (item) => item.precioTexto || "—",
                      },
                      {
                        clave: "copias",
                        titulo: "Copias",
                        tipo: "numero",
                        render: (item) => (
                          <input
                            type="text"
                            inputMode="numeric"
                            className="input-copias-sm"
                            aria-label={`Copias para ${item.titulo}`}
                            value={copiasBorrador[item.id] ?? String(item.copias)}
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
                        ),
                      },
                      {
                        clave: "quitar",
                        titulo: "Quitar",
                        tipo: "acciones",
                        render: (item) => (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-sm"
                            title={`Quitar ${item.titulo}`}
                            aria-label={`Quitar ${item.titulo}`}
                            onClick={() => setLote((prev) => prev.filter((x) => x.id !== item.id))}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        ),
                      },
                    ]}
                  />
                </div>
              )}
            </SeccionCard>
          </div>

          <SeccionCard
            titulo="Vista previa de etiquetas"
            className="col-span-5 sticky-aside etiquetas-print-area"
            acciones={<span className="chip info mono">{totalCopias} copias</span>}
          >
            {lote.length > 0 ? (
              <div className="etiquetas-preview-scroll">
                <div className="etiquetas-grid">
                  {lote.flatMap((item) =>
                    Array.from({ length: Math.max(1, Math.min(MAX_COPIAS_ETIQUETA, item.copias)) }).map((_, idx) => (
                      <div key={`${item.id}-${idx}`} className="etiqueta-card">
                        <strong dir="auto">{item.titulo}</strong>
                        {item.precioTexto && <span>{item.precioTexto}</span>}
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox={`0 0 ${item.geometria.width} ${item.geometria.height}`}
                          width={item.geometria.width}
                          height={item.geometria.height}
                          preserveAspectRatio="xMidYMid meet"
                          className="etiqueta-svg"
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
          </SeccionCard>
        </div>
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "impresora")}
        labelledBy={obtenerIdTab(tabsId, "impresora")}
        oculto={tab !== "impresora"}
      >
        <FormularioImpresora
          puedeImprimir={puedeImprimir}
          puedeConfig={puedeConfig}
          ocultarEnImpresion
        />
      </TabPanel>
    </div>
  );
}
