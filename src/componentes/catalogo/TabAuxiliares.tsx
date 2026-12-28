/**
 * Pestaña de tablas auxiliares del catálogo: categorías (conservando color),
 * listas de precios (conservando predeterminada y activa) y alícuotas de IVA.
 */

import { useState, type FormEvent } from "react";
import { Edit3 } from "lucide-react";
import { ListaEditable } from "../ui/ListaEditable";
import {
  guardarCategoria,
  guardarListaPrecio,
  type AlicuotaIva,
  type Categoria,
  type ListaPrecio,
} from "../../lib/catalogo";
import { formatearBpsEs, parsearBpsEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";

/**
 * Paleta fija de 8 colores para categorías definida en `src/estilos/tokens.css` (`--cat-1..--cat-8`).
 * Garantiza contraste y diferenciación estable tanto en Papel como en Obsidiana.
 */
export const COLORES_CATEGORIA = [
  { etiqueta: "Cobalto", token: "var(--cat-1)" },
  { etiqueta: "Esmeralda", token: "var(--cat-2)" },
  { etiqueta: "Ámbar", token: "var(--cat-3)" },
  { etiqueta: "Carmesí", token: "var(--cat-4)" },
  { etiqueta: "Violeta", token: "var(--cat-5)" },
  { etiqueta: "Petróleo", token: "var(--cat-6)" },
  { etiqueta: "Magenta", token: "var(--cat-7)" },
  { etiqueta: "Pizarra", token: "var(--cat-8)" },
] as const;

const MAPA_COLORES_LEGACY: Readonly<Record<string, string>> = {
  "var(--accent)": "var(--cat-1)",
  "var(--accent-text)": "var(--cat-1)",
  "var(--ok)": "var(--cat-2)",
  "var(--ok-text)": "var(--cat-2)",
  "var(--warn)": "var(--cat-3)",
  "var(--warn-text)": "var(--cat-3)",
  "var(--err)": "var(--cat-4)",
  "var(--err-text)": "var(--cat-4)",
};

export function tokenCategoria(color: string | undefined): string {
  if (!color) return COLORES_CATEGORIA[0].token;
  if (COLORES_CATEGORIA.some((opcion) => opcion.token === color)) return color;
  const legacy = MAPA_COLORES_LEGACY[color];
  if (legacy) return legacy;
  return COLORES_CATEGORIA[0].token;
}

function formatearBpsParaInput(bps: number): string {
  const sinPorcentaje = formatearBpsEs(bps, 2).replace(/%$/, "");
  return sinPorcentaje.includes(",")
    ? sinPorcentaje.replace(/0+$/, "").replace(/,$/, "")
    : sinPorcentaje;
}

function SwatchCategoria({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-block",
        width: 12,
        height: 12,
        borderRadius: "var(--radius-full)",
        border: "1px solid var(--line-strong)",
        backgroundColor: tokenCategoria(color),
        flexShrink: 0,
      }}
    />
  );
}

export function TabAuxiliares({
  categorias,
  listas,
  alicuotas,
  listasActivas,
  puedeEditar,
  onRecargar,
  onMensaje,
}: {
  categorias: Categoria[];
  listas: ListaPrecio[];
  alicuotas: AlicuotaIva[];
  listasActivas: boolean;
  puedeEditar: boolean;
  onRecargar: () => Promise<void>;
  onMensaje: (m: { tipo: "ok" | "err" | "info"; texto: string }) => void;
}) {
  const [editCatId, setEditCatId] = useState<number | null>(null);
  const [editCatColor, setEditCatColor] = useState("");
  const [nuevaCat, setNuevaCat] = useState("");

  const [editListaId, setEditListaId] = useState(0);
  const [editListaPredeterminada, setEditListaPredeterminada] = useState(false);
  const [editListaActiva, setEditListaActiva] = useState(true);
  const [nuevaListaCod, setNuevaListaCod] = useState("");
  const [nuevaListaNom, setNuevaListaNom] = useState("");
  const [nuevaListaAjustePct, setNuevaListaAjustePct] = useState("0");

  async function manejarAltaCategoria(ev: FormEvent) {
    ev.preventDefault();
    try {
      const colorExistente =
        editCatId !== null
          ? editCatColor || categorias.find((c) => c.id === editCatId)?.color
          : editCatColor;
      await guardarCategoria({
        id: editCatId,
        nombre: nuevaCat,
        color: tokenCategoria(colorExistente),
        orden: categorias.length,
        activa: true,
      });
      const eraEdicion = editCatId !== null;
      setEditCatId(null);
      setEditCatColor("");
      setNuevaCat("");
      emitirDatosActualizados();
      onMensaje({
        tipo: "ok",
        texto: eraEdicion ? "Categoría actualizada." : "Categoría creada.",
      });
      await onRecargar();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la categoría."),
      });
    }
  }

  async function manejarAltaLista(ev: FormEvent) {
    ev.preventDefault();
    const ajusteBps = parsearBpsEs(nuevaListaAjustePct || "0", true);
    if (ajusteBps === null) {
      onMensaje({ tipo: "err", texto: "El porcentaje de ajuste de la lista no es válido." });
      return;
    }
    try {
      const orig = editListaId > 0 ? listas.find((l) => l.id === editListaId) : undefined;
      await guardarListaPrecio({
        id: editListaId,
        codigo: nuevaListaCod,
        nombre: nuevaListaNom,
        ajuste_bps: ajusteBps,
        predeterminada: editListaId > 0 ? (orig?.predeterminada ?? editListaPredeterminada) : false,
        activa: editListaId > 0 ? (orig?.activa ?? editListaActiva) : true,
      });
      setEditListaId(0);
      setEditListaPredeterminada(false);
      setEditListaActiva(true);
      setNuevaListaCod("");
      setNuevaListaNom("");
      setNuevaListaAjustePct("0");
      emitirDatosActualizados();
      onMensaje({ tipo: "ok", texto: "Lista de precios guardada." });
      await onRecargar();
    } catch (err) {
      onMensaje({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo guardar la lista de precios."),
      });
    }
  }

  return (
    <div className="modulos-grid">
      <section className="card form-stack">
        <h2>Categorías ({categorias.length})</h2>
        {puedeEditar && (
          <form className="acciones-fila" onSubmit={(e) => void manejarAltaCategoria(e)}>
            <input
              type="text"
              placeholder="Nueva categoría"
              aria-label="Nombre de nueva categoría"
              value={nuevaCat}
              onChange={(e) => setNuevaCat(e.target.value)}
              required
            />
            <div className="acciones-fila" style={{ gap: 6 }}>
              <SwatchCategoria color={editCatColor} />
              <select
                aria-label="Color de categoría"
                value={tokenCategoria(editCatColor)}
                onChange={(e) => setEditCatColor(e.target.value)}
              >
                {COLORES_CATEGORIA.map((opcion) => (
                  <option key={opcion.token} value={opcion.token}>
                    {opcion.etiqueta}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn btn-primario btn-sm">
              {editCatId !== null ? "Actualizar" : "Agregar"}
            </button>
            {editCatId !== null && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setEditCatId(null);
                  setEditCatColor("");
                  setNuevaCat("");
                }}
              >
                Cancelar
              </button>
            )}
          </form>
        )}
        <ListaEditable
          ariaLabel="Categorías registradas"
          elementos={categorias}
          obtenerClave={(c) => String(c.id)}
          obtenerTexto={(c) => c.nombre}
          vacio="Aún no hay categorías cargadas."
          renderEtiqueta={(c) => (
            <span className="acciones-fila" style={{ gap: 8, minWidth: 0, flexWrap: "nowrap" }}>
              <SwatchCategoria color={c.color} />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  minWidth: 0,
                }}
              >
                {c.nombre}
              </span>
            </span>
          )}
          renderAcciones={(c) =>
            puedeEditar ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setEditCatId(c.id);
                  setEditCatColor(tokenCategoria(c.color));
                  setNuevaCat(c.nombre);
                }}
              >
                <Edit3 size={12} aria-hidden="true" /> Editar
              </button>
            ) : null
          }
        />
      </section>

      <section className="card form-stack">
        <h2>
          Listas de precios ({listas.length}){" "}
          {!listasActivas && <span className="chip warn">Módulo desactivado</span>}
        </h2>
        {puedeEditar && (
          <form className="acciones-fila" onSubmit={(e) => void manejarAltaLista(e)}>
            <input
              type="text"
              placeholder="Código (ej. may)"
              aria-label="Código de lista"
              spellCheck={false}
              value={nuevaListaCod}
              onChange={(e) => setNuevaListaCod(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="Nombre"
              aria-label="Nombre de lista"
              value={nuevaListaNom}
              onChange={(e) => setNuevaListaNom(e.target.value)}
              required
            />
            <input
              type="text"
              inputMode="decimal"
              placeholder="% ajuste"
              aria-label="Porcentaje de ajuste de la lista"
              value={nuevaListaAjustePct}
              onChange={(e) => setNuevaListaAjustePct(e.target.value)}
            />
            <button type="submit" className="btn btn-primario btn-sm">
              {editListaId > 0 ? "Actualizar" : "Agregar"}
            </button>
            {editListaId > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setEditListaId(0);
                  setEditListaPredeterminada(false);
                  setEditListaActiva(true);
                  setNuevaListaCod("");
                  setNuevaListaNom("");
                  setNuevaListaAjustePct("0");
                }}
              >
                Cancelar
              </button>
            )}
          </form>
        )}
        <ListaEditable
          ariaLabel="Listas de precios"
          elementos={listas}
          obtenerClave={(l) => String(l.id)}
          obtenerTexto={(l) => `${l.nombre} (${formatearBpsEs(l.ajuste_bps, 1)})`}
          vacio="Aún no hay listas de precios."
          renderEtiqueta={(l) => (
            <>
              <strong>{l.nombre}</strong> ({formatearBpsEs(l.ajuste_bps, 1)})
            </>
          )}
          renderAcciones={(l) =>
            puedeEditar ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setEditListaId(l.id);
                  setEditListaPredeterminada(l.predeterminada);
                  setEditListaActiva(l.activa);
                  setNuevaListaCod(l.codigo);
                  setNuevaListaNom(l.nombre);
                  setNuevaListaAjustePct(formatearBpsParaInput(l.ajuste_bps));
                }}
              >
                <Edit3 size={12} aria-hidden="true" /> Editar
              </button>
            ) : null
          }
        />
      </section>

      <section className="card form-stack">
        <h2>Alícuotas IVA (ARCA)</h2>
        <ListaEditable
          ariaLabel="Alícuotas de IVA"
          elementos={alicuotas}
          obtenerClave={(a) => String(a.id)}
          obtenerTexto={(a) => `Cód. ${a.codigo_arca} — ${a.nombre} (${formatearBpsEs(a.tasa_bps, 1)})`}
          vacio="Sin alícuotas configuradas."
          renderEtiqueta={(a) => (
            <>
              Cód. {a.codigo_arca} — <strong>{a.nombre}</strong> ({formatearBpsEs(a.tasa_bps, 1)})
            </>
          )}
          renderAcciones={(a) =>
            a.predeterminada ? <span className="chip info">Predet.</span> : null
          }
        />
      </section>
    </div>
  );
}
