/**
 * Modal accesible de alta rápida de producto desde código escaneado inexistente en POS.
 * Usa `<form noValidate>`, errores inline por campo, categoría, IVA, `controla_stock`
 * y `.modal-foot` fijo fuera del área scrollable (`.modal-body`).
 */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { MoneyInput } from "../ui/MoneyInput";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import { useModalAccesible } from "../ui/useModalAccesible";
import { notificar } from "../../lib/avisos";
import {
  guardarProducto,
  type AlicuotaIva,
  type Categoria,
} from "../../lib/catalogo";
import { formatearBpsEs, parsearCentavosEs, parsearMilesimas } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import type { ProductoPos } from "../../lib/transacciones";

interface ErroresAltaRapida {
  nombre?: string | undefined;
  precio?: string | undefined;
  stock?: string | undefined;
}

export interface ModalAltaRapidaPosProps {
  codigo: string | null;
  categorias: Categoria[];
  alicuotasIva: AlicuotaIva[];
  permitirStockNegativo?: boolean | undefined;
  onCerrar: () => void;
  onCreado: (producto: ProductoPos, stockInicialMilli: number) => void | Promise<void>;
}

export function ModalAltaRapidaPos({
  codigo,
  categorias,
  alicuotasIva,
  permitirStockNegativo = false,
  onCerrar,
  onCreado,
}: ModalAltaRapidaPosProps) {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const creandoRef = useRef(false);

  const [nombre, setNombre] = useState("");
  const [precio, setPrecio] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [alicuotaIvaId, setAlicuotaIvaId] = useState("");
  const [controlaStock, setControlaStock] = useState(true);
  const [stock, setStock] = useState("1");
  const [errores, setErrores] = useState<ErroresAltaRapida>({});
  const [creando, setCreando] = useState(false);

  // Al abrir para un código nuevo, resetear campos y preseleccionar IVA predeterminado.
  useEffect(() => {
    if (codigo === null) return;
    setNombre("");
    setPrecio("");
    setCategoriaId("");
    const ivaDef = alicuotasIva.find((a) => a.predeterminada) ?? alicuotasIva[0];
    setAlicuotaIvaId(ivaDef ? String(ivaDef.id) : "");
    setControlaStock(true);
    setStock("1");
    setErrores({});
  }, [codigo, alicuotasIva]);

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (codigo !== null && !dlg.open) dlg.showModal();
    if (codigo === null && dlg.open) dlg.close();
  }, [codigo]);

  useEffect(() => {
    const dlg = dlgRef.current;
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  useModalAccesible({
    abierto: codigo !== null,
    contenedor: dlgRef,
    focoInicial: "#alta-rapida-nom",
    alEscape: creando ? undefined : onCerrar,
  });

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!codigo || creandoRef.current) return;

    const errs: ErroresAltaRapida = {};
    const nombreLimpio = nombre.trim();
    const precioC = parsearCentavosEs(precio);
    const stockMilli = controlaStock
      ? parsearMilesimas(stock.trim() === "" ? "1" : stock, false)
      : 0;

    if (!nombreLimpio) {
      errs.nombre = "Ingresá un nombre para el producto.";
    }
    if (!precioC || precioC <= 0) {
      errs.precio = "Ingresá un precio de venta mayor a cero.";
    }
    if (controlaStock && (stockMilli === null || stockMilli < 1000)) {
      errs.stock = "El stock inicial debe ser al menos 1 unidad.";
    }

    setErrores(errs);
    if (Object.keys(errs).length > 0 || !precioC) {
      return;
    }

    creandoRef.current = true;
    setCreando(true);
    try {
      const catIdNum = categoriaId ? Number(categoriaId) : null;
      const ivaIdNum = alicuotaIvaId ? Number(alicuotaIvaId) : null;
      const stockGuardar = controlaStock ? (stockMilli ?? 1000) : 0;

      const guardado = await guardarProducto({
        id: null,
        sku: codigo,
        nombre: nombreLimpio,
        variante: "",
        marca: "",
        ubicacion: "",
        categoria_id: catIdNum,
        proveedor_id: null,
        unidad_id: null,
        alicuota_iva_id: ivaIdNum,
        costo_centavos: null,
        precio_centavos: precioC,
        stock_milli: stockGuardar,
        stock_min_milli: 0,
        stock_obj_milli: 0,
        controla_stock: controlaStock,
        es_pesable: false,
        es_combo: false,
        favorito: false,
        activo: true,
        codigos: [
          {
            id: 0,
            codigo,
            es_principal: true,
            cantidad_bulto_milli: 1000,
          },
        ],
        variantes: [],
        lotes: [],
        combo_componentes: [],
      });

      const prod = guardado.producto;
      const nuevoPos: ProductoPos = {
        id: prod.id,
        sku: prod.sku,
        codigo_barras: codigo,
        nombre: prod.nombre,
        variante: prod.variante,
        unidad: prod.unidad_codigo || "u.",
        permite_decimales: prod.es_pesable,
        paso_milli: prod.es_pesable ? 100 : 1000,
        precio_centavos: prod.precio_centavos,
        costo_centavos: prod.costo_centavos,
        stock_milli: prod.stock_milli,
        controla_stock: prod.controla_stock,
        alicuota_iva_bps: prod.alicuota_iva_bps,
        favorito: prod.favorito,
        categoria_id: prod.categoria_id,
        categoria_nombre: prod.categoria_nombre,
        stock_min_milli: prod.stock_min_milli,
        es_combo: prod.es_combo,
        es_pesable: prod.es_pesable,
        tiene_variantes: false,
        permitir_stock_negativo: permitirStockNegativo,
      };
      await onCreado(nuevoPos, stockGuardar);
      onCerrar();
    } catch (err) {
      notificar({
        id: "pos-alta-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo crear el producto."),
      });
    } finally {
      creandoRef.current = false;
      setCreando(false);
    }
  }

  return (
    <dialog
      ref={dlgRef}
      className="modal"
      aria-labelledby="titulo-alta-rapida"
      onCancel={(e) => {
        e.preventDefault();
        if (!creando) onCerrar();
      }}
    >
      <div className="modal-head">
        <h2 id="titulo-alta-rapida">Alta rápida de producto</h2>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Cerrar alta rápida"
          disabled={creando}
          onClick={onCerrar}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form noValidate onSubmit={(ev) => void manejarSubmit(ev)}>
        <div className="modal-body form-stack">
          <p className="texto-suave">
            Código escaneado: <strong className="mono">{codigo}</strong>. Se mantienen los
            productos ya cargados en el ticket.
          </p>

          <div className="campo">
            <label htmlFor="alta-rapida-nom">Nombre</label>
            <input
              id="alta-rapida-nom"
              type="text"
              autoComplete="off"
              aria-invalid={errores.nombre ? true : undefined}
              aria-describedby={errores.nombre ? "alta-rapida-nom-err" : undefined}
              value={nombre}
              onChange={(e) => {
                setNombre(e.target.value);
                if (errores.nombre) setErrores((prev) => ({ ...prev, nombre: undefined }));
              }}
            />
            {errores.nombre && (
              <span id="alta-rapida-nom-err" className="texto-err" role="alert">
                {errores.nombre}
              </span>
            )}
          </div>

          <div className="form-grid-2">
            <Select
              id="alta-rapida-cat"
              etiqueta="Categoría"
              placeholder="Sin categoría"
              value={categoriaId}
              onChange={(e) => setCategoriaId(e.target.value)}
              opciones={categorias.map((c) => ({
                valor: String(c.id),
                etiqueta: c.nombre,
              }))}
            />
            <Select
              id="alta-rapida-iva"
              etiqueta="Alícuota IVA"
              placeholder={alicuotasIva.length === 0 ? "Predeterminada (21%)" : undefined}
              value={alicuotaIvaId}
              onChange={(e) => setAlicuotaIvaId(e.target.value)}
              opciones={alicuotasIva.map((a) => ({
                valor: String(a.id),
                etiqueta: `${a.nombre} (${formatearBpsEs(a.tasa_bps, 1)})`,
              }))}
            />
          </div>

          <div className="campo">
            <MoneyInput
              id="alta-rapida-precio"
              etiqueta="Precio de venta"
              valor={precio}
              onChange={(val) => {
                setPrecio(val);
                if (errores.precio) setErrores((prev) => ({ ...prev, precio: undefined }));
              }}
            />
            {errores.precio && (
              <span id="alta-rapida-precio-err" className="texto-err" role="alert">
                {errores.precio}
              </span>
            )}
          </div>

          <Switch
            etiqueta="Controla stock"
            detalle="Si lo desactivás, podrás vender sin límite de existencias."
            activo={controlaStock}
            onChange={(activo) => {
              setControlaStock(activo);
              if (!activo && errores.stock) {
                setErrores((prev) => ({ ...prev, stock: undefined }));
              }
            }}
          />

          {controlaStock && (
            <div className="campo">
              <label htmlFor="alta-rapida-stock">Stock inicial</label>
              <input
                id="alta-rapida-stock"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={errores.stock ? true : undefined}
                aria-describedby={errores.stock ? "alta-rapida-stock-err" : undefined}
                value={stock}
                onChange={(e) => {
                  setStock(e.target.value);
                  if (errores.stock) setErrores((prev) => ({ ...prev, stock: undefined }));
                }}
              />
              {errores.stock ? (
                <span id="alta-rapida-stock-err" className="texto-err" role="alert">
                  {errores.stock}
                </span>
              ) : (
                <small className="texto-suave">
                  Mínimo 1 unidad para poder agregarlo al ticket inmediatamente.
                </small>
              )}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" disabled={creando} onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primario" disabled={creando}>
            {creando ? "Creando…" : "Crear y agregar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
