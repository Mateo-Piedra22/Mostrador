/**
 * Pestaña de tablas auxiliares del catálogo: categorías (conservando color),
 * listas de precios (conservando predeterminada y activa) y alícuotas de IVA.
 */

import { useState, type FormEvent } from "react";
import { Edit3 } from "lucide-react";
import { toast } from "sonner";
import {
  guardarCategoria,
  guardarListaPrecio,
  type AlicuotaIva,
  type Categoria,
  type ListaPrecio,
} from "../../lib/catalogo";
import { formatearBpsEs, parsearBpsEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";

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
          ? editCatColor || categorias.find((c) => c.id === editCatId)?.color || ""
          : "";
      const colorToken =
        colorExistente ||
        (typeof document !== "undefined"
          ? getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()
          : "");
      await guardarCategoria({
        id: editCatId,
        nombre: nuevaCat,
        color: colorToken,
        orden: categorias.length,
        activa: true,
      });
      const eraEdicion = editCatId !== null;
      setEditCatId(null);
      setEditCatColor("");
      setNuevaCat("");
      toast.success(eraEdicion ? "Categoría actualizada." : "Categoría creada.");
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
        <ul>
          {categorias.map((c) => (
            <li key={c.id} className="acciones-fila" style={{ marginBottom: 4 }}>
              <span>{c.nombre}</span>
              {puedeEditar && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEditCatId(c.id);
                    setEditCatColor(c.color);
                    setNuevaCat(c.nombre);
                  }}
                >
                  <Edit3 size={12} aria-hidden="true" /> Editar
                </button>
              )}
            </li>
          ))}
        </ul>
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
        <ul>
          {listas.map((l) => (
            <li key={l.id} className="acciones-fila" style={{ marginBottom: 4 }}>
              <span>
                <strong>{l.nombre}</strong> ({formatearBpsEs(l.ajuste_bps, 1)})
              </span>
              {puedeEditar && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEditListaId(l.id);
                    setEditListaPredeterminada(l.predeterminada);
                    setEditListaActiva(l.activa);
                    setNuevaListaCod(l.codigo);
                    setNuevaListaNom(l.nombre);
                    setNuevaListaAjustePct(String(l.ajuste_bps / 100).replace(".", ","));
                  }}
                >
                  <Edit3 size={12} aria-hidden="true" /> Editar
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card form-stack">
        <h2>Alícuotas IVA (ARCA)</h2>
        <ul>
          {alicuotas.map((a) => (
            <li key={a.id}>
              Cód. {a.codigo_arca} — <strong>{a.nombre}</strong> (
              {formatearBpsEs(a.tasa_bps, 1)})
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
