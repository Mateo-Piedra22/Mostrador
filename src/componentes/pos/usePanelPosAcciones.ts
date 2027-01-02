/* eslint-disable react-hooks/exhaustive-deps -- refs y setters del modelo son estables (useRef/useState); se conservan las dependencias originales del componente. */

import type { PanelPosCargaModelo } from "./usePanelPosCarga";
import { useCallback, useMemo } from "react";

import { aplicarListaPrecio, aplicarPromocionesPos, calcularBilletesRapidos, calcularCobroPos, formatearEtiquetaVariante, quitarClaveDraft } from "./posCalculos";

import { notificar } from "../../lib/avisos";

import { resolverCodigoBarrasPos, type SerieProducto, type VarianteProducto } from "../../lib/catalogo";

import { parsearCodigoEscaner, reproducirBeepEscaner } from "../../lib/escanerHid";

import { formatearMilesimasEs, hoyArgentinaYmd, parsearCentavosEs, parsearMilesimas } from "../../lib/dinero";

import { extraerMensajeError } from "../../lib/ipc";

import { enEntornoTauri } from "../../lib/tauri";

import { requiereIdentificacionConsumidorFinal } from "../../lib/validacion";

import { guardarCarritoActivo, limpiarIdempotenciaVenta, prepararConversionPresupuesto, type LineaCarrito, type ProductoPos } from "../../lib/transacciones";

export function usePanelPosAcciones(modelo: PanelPosCargaModelo) {
  const { perfil, listasActivas, combosActivos, arcaActiva, puedeAltaRapida, cfgHid, colaGuardadoRef, busqueda, setVistaPos, setCategoriaFiltroId, setOcultarSinStock, setSoloBajoStock, setSoloCombos, setSoloPesables, setOrdenPos, denominaciones, medios, clientes, listasPrecios, promociones, listaPrecioId, setListaPrecioId, lineas, setLineas, clienteId, nota, presupuestoId, tramos, abonadoTexto, setAbonadoTexto, setTokenAutorizacion, setAutorizadoPor, setCantidadesDraft, setLineaFlashId, variantesPorProducto, estadoTurno, setAltaCodigo, notaLineaTimerRef, lineaFlashTimerRef, montadoRef, lineasRef, claveSesion, descuentoBps, irACaja, persistirPrefPos, cargarCatalogoPos, cargarInicial, productosPorId, stockRestanteDe } = modelo;
  function limpiarFiltrosPos() {
    setVistaPos("todos");
    setCategoriaFiltroId("");
    setSoloBajoStock(false);
    setSoloCombos(false);
    setSoloPesables(false);
    setOcultarSinStock(true);
    setOrdenPos("favoritos");
    persistirPrefPos({ vistaPos: "todos", ocultarSinStock: true, ordenPos: "favoritos" });
    void cargarCatalogoPos(busqueda, "", true);
  }

  const listaActiva = useMemo(
    () =>
      listasActivas && listaPrecioId !== null
        ? (listasPrecios.find((lp) => lp.id === listaPrecioId) ?? null)
        : null,
    [listasActivas, listaPrecioId, listasPrecios],
  );

  const lineasConLista = useMemo(
    () =>
      lineas.map((l) => {
        const prod = l.producto_id !== null ? productosPorId.get(l.producto_id) : undefined;
        if (!prod) {
          const base =
            l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
          const ajustado = aplicarListaPrecio(base, listaActiva);
          return ajustado === l.precio_unit_centavos
            ? l
            : { ...l, precio_unit_centavos: ajustado };
        }
        // Paridad con backend: la lista de precios se aplica sobre `p_base` y luego el extra de variante.
        const extraVariante = l.variante_id
          ? (variantesPorProducto[prod.id]?.find((v) => v.id === l.variante_id)
              ?.precio_extra_centavos ??
            Math.max(0, l.precio_orig_centavos - prod.precio_centavos))
          : 0;
        const conLista = Math.max(
          0,
          aplicarListaPrecio(prod.precio_centavos, listaActiva) + extraVariante,
        );
        const ajustado = combosActivos
          ? aplicarPromocionesPos(
              conLista,
              prod.id,
              l.cantidad_milli,
              promociones,
              hoyArgentinaYmd(),
            )
          : conLista;
        return ajustado === l.precio_unit_centavos
          ? l
          : { ...l, precio_unit_centavos: ajustado };
      }),
    [
      lineas,
      listaActiva,
      productosPorId,
      variantesPorProducto,
      combosActivos,
      promociones,
    ],
  );

  const calculo = useMemo(
    () =>
      calcularCobroPos({
        lineas: lineasConLista,
        descuentoBps,
        tramos,
        medios,
        redondeoPesos: Math.trunc(perfil.redondeo_comercial_centavos / 100),
      }),
    [descuentoBps, lineasConLista, medios, perfil.redondeo_comercial_centavos, tramos],
  );

  const clienteSeleccionado = useMemo(
    () => clientes.find((c) => c.id === clienteId) ?? null,
    [clientes, clienteId],
  );
  const alertaRg5700 =
    arcaActiva &&
    requiereIdentificacionConsumidorFinal(calculo.totalNeto, clienteSeleccionado?.documento);
  const faltaClienteRequerido = calculo.requiereClientePorMedio && clienteId === null;

  const abonadoCentavos = useMemo(
    () => (abonadoTexto.trim() ? parsearCentavosEs(abonadoTexto) : null),
    [abonadoTexto],
  );

  const vueltoOFaltante = useMemo(() => {
    if (!calculo.hayEfectivo || calculo.montoEfectivo <= 0 || abonadoCentavos === null) {
      return null;
    }
    return abonadoCentavos - calculo.montoEfectivo;
  }, [abonadoCentavos, calculo.hayEfectivo, calculo.montoEfectivo]);

  const billetesRapidos = useMemo(
    () =>
      calculo.hayEfectivo
        ? calcularBilletesRapidos(calculo.montoEfectivo, denominaciones)
        : [],
    [calculo.hayEfectivo, calculo.montoEfectivo, denominaciones],
  );

  const persistir = useCallback(
    async (
      nuevasLineas: LineaCarrito[],
      descBps = descuentoBps,
      cli = clienteId,
      n = nota,
      presId = presupuestoId,
    ) => {
      limpiarIdempotenciaVenta(claveSesion);
      lineasRef.current = nuevasLineas;
      setLineas(nuevasLineas);
      const snapshot = {
        lineas: nuevasLineas,
        descuento_bps: descBps,
        cliente_id: cli,
        nota: n,
        presupuesto_origen_id: presId,
      };
      await colaGuardadoRef.current.encolar(async () => {
        try {
          await guardarCarritoActivo(snapshot, claveSesion);
        } catch (err) {
          if (!montadoRef.current) return;
          notificar({
            id: "pos-guardar-ticket-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo guardar el ticket."),
          });
        }
      });
    },
    [claveSesion, clienteId, descuentoBps, nota, presupuestoId],
  );

  async function agregarProducto(p: ProductoPos) {
    const actuales = lineasRef.current;
    const restante = stockRestanteDe(p, actuales);
    if (restante !== null) {
      if (p.stock_milli <= 0) {
        reproducirBeepEscaner("error");
        notificar({
          id: "pos-sin-stock",
          tono: "error",
          texto: `Sin stock disponible de “${p.nombre}”.`,
        });
        return;
      }
      if (restante <= 0) {
        reproducirBeepEscaner("error");
        notificar({
          id: "pos-tope-stock",
          tono: "aviso",
          texto: `Ya agregaste todo el stock disponible de “${p.nombre}” (${formatearMilesimasEs(p.stock_milli)} ${p.unidad}).`,
        });
        return;
      }
    }
    const delta = restante !== null && restante < p.paso_milli ? restante : p.paso_milli;
    const existente = actuales.find((l) => l.producto_id === p.id && !l.variante_id);
    if (existente) {
      setCantidadesDraft((prev) =>
        existente.linea_id in prev ? quitarClaveDraft(prev, existente.linea_id) : prev,
      );
    }
    const nuevas = existente
      ? actuales.map((l) =>
          l.linea_id === existente.linea_id
            ? {
                ...l,
                cantidad_milli: l.cantidad_milli + delta,
                permite_decimales: p.permite_decimales,
                paso_milli: p.paso_milli,
                stock_milli: p.stock_milli,
                controla_stock: p.controla_stock,
                es_combo: p.es_combo,
                permitir_stock_negativo: p.permitir_stock_negativo,
              }
            : l,
        )
      : [
          ...actuales,
          {
            linea_id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            producto_id: p.id,
            sku: p.sku,
            nombre: p.nombre,
            variante: p.variante,
            unidad: p.unidad,
            cantidad_milli: delta,
            precio_unit_centavos: p.precio_centavos,
            precio_orig_centavos: p.precio_centavos,
            costo_unit_centavos: p.costo_centavos,
            alicuota_iva_bps: p.alicuota_iva_bps,
            nota: "",
            permite_decimales: p.permite_decimales,
            paso_milli: p.paso_milli,
            stock_milli: p.stock_milli,
            controla_stock: p.controla_stock,
            es_combo: p.es_combo,
            permitir_stock_negativo: p.permitir_stock_negativo,
          },
        ];
    if (restante !== null && delta < p.paso_milli) {
      notificar({
        id: "pos-ultimo-stock",
        tono: "aviso",
        texto: `Se agregó el último stock disponible de “${p.nombre}” (${formatearMilesimasEs(delta)} ${p.unidad}).`,
      });
    }
    await persistir(nuevas);
  }

  function resolverStockTotalLinea(linea: LineaCarrito, prod: ProductoPos | undefined): number | undefined {
    if (linea.producto_id !== null && linea.variante_id != null) {
      const varMatch = (variantesPorProducto[linea.producto_id] ?? []).find(
        (v) => v.id === linea.variante_id,
      );
      if (varMatch) return varMatch.stock_milli;
    }
    return prod?.stock_milli ?? linea.stock_milli;
  }

  function cambiarCantidadLinea(lineaId: string, deltaMilli: number) {
    setCantidadesDraft((prev) => (lineaId in prev ? quitarClaveDraft(prev, lineaId) : prev));
    const linea = lineasRef.current.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    let deltaEfectivo = deltaMilli;
    if (deltaMilli > 0 && linea.producto_id !== null) {
      const prod = productosPorId.get(linea.producto_id);
      const permitirNeg = prod?.permitir_stock_negativo ?? linea.permitir_stock_negativo ?? false;
      const controlaStk = prod?.controla_stock ?? linea.controla_stock ?? false;
      const esCombo = prod?.es_combo ?? linea.es_combo ?? false;
      const stockTotal = resolverStockTotalLinea(linea, prod);
      const varObjetivo = linea.variante_id ?? null;
      if (!permitirNeg && controlaStk && !esCombo && stockTotal !== undefined) {
        const enTicket = lineasRef.current.reduce(
          (acc, l) =>
            l.producto_id === linea.producto_id && (l.variante_id ?? null) === varObjetivo
              ? acc + l.cantidad_milli
              : acc,
          0,
        );
        const restante = stockTotal - enTicket;
        if (restante <= 0) {
          notificar({
            id: "pos-max-stock",
            tono: "aviso",
            texto: `Stock máximo alcanzado para “${linea.nombre}” (${formatearMilesimasEs(stockTotal)} ${linea.unidad}).`,
          });
          return;
        }
        if (deltaMilli > restante) {
          deltaEfectivo = restante;
          notificar({
            id: "pos-ajuste-stock",
            tono: "aviso",
            texto: `Ajustado al stock disponible de “${linea.nombre}” (${formatearMilesimasEs(stockTotal)} ${linea.unidad}).`,
          });
        }
      }
    }
    const nuevas = lineasRef.current
      .map((l) =>
        l.linea_id === lineaId ? { ...l, cantidad_milli: l.cantidad_milli + deltaEfectivo } : l,
      )
      .filter((l) => l.cantidad_milli > 0);
    void persistir(nuevas);
  }

  function fijarCantidadLinea(lineaId: string, entradaTexto: string) {
    setCantidadesDraft((prev) => quitarClaveDraft(prev, lineaId));
    const linea = lineasRef.current.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    const prod = linea.producto_id !== null ? productosPorId.get(linea.producto_id) : undefined;
    const cantMilli = parsearMilesimas(entradaTexto, false);
    if (cantMilli === null) {
      notificar({
        id: "pos-cant-invalida",
        tono: "error",
        texto: "Ingresá una cantidad válida mayor a cero.",
      });
      return;
    }
    const permiteDecimales = prod?.permite_decimales ?? linea.permite_decimales ?? false;
    if (!permiteDecimales && cantMilli % 1000 !== 0) {
      notificar({
        id: "pos-solo-enteros",
        tono: "error",
        texto: `“${linea.nombre}” solo admite unidades enteras.`,
      });
      return;
    }
    let cantFinal = cantMilli;
    const permitirNeg = prod?.permitir_stock_negativo ?? linea.permitir_stock_negativo ?? false;
    const controlaStk = prod?.controla_stock ?? linea.controla_stock ?? false;
    const esCombo = prod?.es_combo ?? linea.es_combo ?? false;
    const stockTotal = resolverStockTotalLinea(linea, prod);
    const varObjetivo = linea.variante_id ?? null;
    if (!permitirNeg && controlaStk && !esCombo && stockTotal !== undefined) {
      const otras = lineasRef.current.reduce(
        (acc, l) =>
          l.linea_id !== lineaId &&
          l.producto_id === linea.producto_id &&
          (l.variante_id ?? null) === varObjetivo
            ? acc + l.cantidad_milli
            : acc,
        0,
      );
      const maxDisponible = Math.max(0, stockTotal - otras);
      if (maxDisponible <= 0) {
        notificar({
          id: "pos-sin-stock",
          tono: "error",
          texto: `Sin stock disponible para “${linea.nombre}”.`,
        });
        return;
      }
      if (cantFinal > maxDisponible) {
        cantFinal = maxDisponible;
        notificar({
          id: "pos-ajuste-stock",
          tono: "aviso",
          texto: `Cantidad ajustada al stock disponible de “${linea.nombre}” (${formatearMilesimasEs(maxDisponible)} ${linea.unidad}).`,
        });
      }
    }
    if (cantFinal === linea.cantidad_milli) return;
    const nuevas = lineasRef.current.map((l) =>
      l.linea_id === lineaId ? { ...l, cantidad_milli: cantFinal } : l,
    );
    void persistir(nuevas);
  }

  function ajustarLineaAStock(lineaId: string, maxMilli: number) {
    setCantidadesDraft((prev) => (lineaId in prev ? quitarClaveDraft(prev, lineaId) : prev));
    const nuevas =
      maxMilli <= 0
        ? lineasRef.current.filter((l) => l.linea_id !== lineaId)
        : lineasRef.current.map((l) =>
            l.linea_id === lineaId ? { ...l, cantidad_milli: maxMilli } : l,
          );
    void persistir(nuevas);
  }

  function cambiarNotaLinea(lineaId: string, notaNueva: string) {
    limpiarIdempotenciaVenta(claveSesion);
    const nuevas = lineasRef.current.map((l) =>
      l.linea_id === lineaId ? { ...l, nota: notaNueva } : l,
    );
    lineasRef.current = nuevas;
    setLineas(nuevas);
    if (notaLineaTimerRef.current !== null) window.clearTimeout(notaLineaTimerRef.current);
    notaLineaTimerRef.current = window.setTimeout(() => {
      notaLineaTimerRef.current = null;
      void persistir(lineasRef.current);
    }, 300);
  }

  function seleccionarVarianteLinea(lineaId: string, variante: VarianteProducto | null) {
    const actuales = lineasRef.current;
    const linea = actuales.find((l) => l.linea_id === lineaId);
    if (!linea) return;
    const prod = linea.producto_id !== null ? productosPorId.get(linea.producto_id) : undefined;
    const precioBase = prod?.precio_centavos ?? linea.precio_orig_centavos;
    const precioConVar = variante
      ? Math.max(0, precioBase + variante.precio_extra_centavos)
      : precioBase;
    const etiquetaVar = variante
      ? formatearEtiquetaVariante(variante.atributos_json, variante.sku_variante)
      : (prod?.variante ?? "");
    const nuevas = actuales.map((l) =>
      l.linea_id === lineaId
        ? {
            ...l,
            variante_id: variante?.id ?? null,
            variante: etiquetaVar,
            serie_id: null,
            serie: "",
            precio_orig_centavos: precioConVar,
            precio_unit_centavos: precioConVar,
            stock_milli: variante ? variante.stock_milli : (prod?.stock_milli ?? l.stock_milli),
          }
        : l,
    );
    void persistir(nuevas);
  }

  function seleccionarSerieLinea(lineaId: string, serie: SerieProducto | null) {
    const nuevas = lineasRef.current.map((l) =>
      l.linea_id === lineaId
        ? { ...l, serie_id: serie?.id ?? null, serie: serie?.serie ?? "" }
        : l,
    );
    void persistir(nuevas);
  }

  const procesarCodigoEscaneado = useCallback(
    async (raw: string) => {
      if (!enEntornoTauri()) return;
      if (estadoTurno === "cerrada") {
        notificar({
          id: "pos-turno-cerrado-aviso",
          tono: "aviso",
          texto: "Caja cerrada: abrí un turno en Caja antes de cobrar.",
          accion: { etiqueta: "Abrir caja", onClick: irACaja },
        });
      }
      const parsed = parsearCodigoEscaner(raw);
      if (parsed.tipo === "presupuesto") {
        try {
          const carrito = await prepararConversionPresupuesto(parsed.id, false, false);
          await colaGuardadoRef.current.encolar(() => guardarCarritoActivo(carrito, claveSesion));
          setListaPrecioId(null);
          setTokenAutorizacion(null);
          setAutorizadoPor(null);
          setAbonadoTexto("");
          setCantidadesDraft({});
          await cargarInicial();
          reproducirBeepEscaner("ok", cfgHid.sonido_habilitado);
          notificar({
            id: "pos-presupuesto-cargado",
            tono: "exito",
            texto: `Presupuesto #${parsed.id} cargado en el ticket.`,
          });
        } catch (err) {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          notificar({
            id: "pos-presupuesto-error",
            tono: "error",
            texto: extraerMensajeError(err, `No se pudo cargar el presupuesto #${parsed.id}.`),
          });
        }
        return;
      }
      if (parsed.tipo === "venta") {
        reproducirBeepEscaner("warn", cfgHid.sonido_habilitado);
        notificar({
          id: "pos-ticket-detectado",
          tono: "info",
          texto: `Ticket #${parsed.id} detectado. Abrilo desde la sección Ventas.`,
        });
        return;
      }
      if (parsed.tipo === "qr_arca") {
        reproducirBeepEscaner("warn", cfgHid.sonido_habilitado);
        const cuit = parsed.datos?.["cuit"];
        notificar({
          id: "pos-qr-arca",
          tono: "info",
          texto: cuit
            ? `QR fiscal ARCA leído (CUIT ${String(cuit)}).`
            : "QR fiscal ARCA detectado.",
        });
        return;
      }
      const codigo = parsed.tipo === "gs1" ? (parsed.gtin ?? parsed.raw) : parsed.codigo;
      try {
        const res = await resolverCodigoBarrasPos(codigo);
        if (!res) {
          reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
          if (puedeAltaRapida) {
            setAltaCodigo(codigo);
            notificar({
              id: "pos-codigo-no-encontrado",
              tono: "info",
              texto: `Código ${codigo} no encontrado. Podés crearlo ahora.`,
            });
          } else {
            notificar({
              id: "pos-codigo-no-encontrado",
              tono: "error",
              texto: `No se encontró un producto para el código “${codigo}”.`,
            });
          }
          return;
        }
        const actuales = lineasRef.current;
        const prodEnMemoria = productosPorId.get(res.producto_id);
        const permitirNeg =
          res.permitir_stock_negativo ?? prodEnMemoria?.permitir_stock_negativo ?? false;
        const controlaStk = res.controla_stock ?? prodEnMemoria?.controla_stock ?? true;
        const esCombo = res.es_combo ?? prodEnMemoria?.es_combo ?? false;
        const stockTotal = res.stock_milli ?? prodEnMemoria?.stock_milli ?? null;
        let cantidadSumar = res.cantidad_milli;
        let avisoStockBajo = false;
        if (!permitirNeg && controlaStk && !esCombo && stockTotal !== null) {
          const enTicket = actuales.reduce(
            (acc, l) => (l.producto_id === res.producto_id ? acc + l.cantidad_milli : acc),
            0,
          );
          const restante = stockTotal - enTicket;
          if (restante <= 0) {
            reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
            notificar({
              id: "pos-sin-stock",
              tono: "error",
              texto:
                stockTotal <= 0
                  ? `Sin stock disponible de “${res.nombre}”.`
                  : `Ya agregaste todo el stock disponible de “${res.nombre}” (${formatearMilesimasEs(stockTotal)} ${res.unidad}).`,
            });
            return;
          }
          if (cantidadSumar > restante) {
            cantidadSumar = restante;
            avisoStockBajo = true;
            notificar({
              id: "pos-ultimo-stock",
              tono: "aviso",
              texto: `Se agregó el último stock disponible de “${res.nombre}” (${formatearMilesimasEs(restante)} ${res.unidad}).`,
            });
          } else if (
            prodEnMemoria &&
            (prodEnMemoria.stock_min_milli ?? 0) > 0 &&
            restante - cantidadSumar <= (prodEnMemoria.stock_min_milli ?? 0)
          ) {
            avisoStockBajo = true;
          }
        }
        const existente = actuales.find((l) => l.producto_id === res.producto_id && !l.variante_id);
        const nuevaLineaId =
          existente?.linea_id ?? `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (existente) {
          setCantidadesDraft((prev) =>
            existente.linea_id in prev ? quitarClaveDraft(prev, existente.linea_id) : prev,
          );
        }
        const notaLinea =
          parsed.tipo === "gs1" && (parsed.lote || parsed.vencimiento)
            ? `Lote ${parsed.lote ?? "—"}${parsed.vencimiento ? ` · Vto ${parsed.vencimiento}` : ""}`
            : "";
        const nuevas: LineaCarrito[] = existente
          ? actuales.map((l) =>
              l.linea_id === existente.linea_id
                ? {
                    ...l,
                    cantidad_milli: l.cantidad_milli + cantidadSumar,
                    permite_decimales: prodEnMemoria?.permite_decimales ?? l.permite_decimales,
                    paso_milli: prodEnMemoria?.paso_milli ?? l.paso_milli,
                    stock_milli: stockTotal ?? l.stock_milli,
                    controla_stock: controlaStk,
                    es_combo: esCombo,
                    permitir_stock_negativo: permitirNeg,
                  }
                : l,
            )
          : [
              ...actuales,
              {
                linea_id: nuevaLineaId,
                producto_id: res.producto_id,
                sku: res.sku,
                nombre: res.nombre,
                variante: res.variante,
                unidad: res.unidad,
                cantidad_milli: cantidadSumar,
                precio_unit_centavos: res.precio_centavos,
                precio_orig_centavos: res.precio_centavos,
                costo_unit_centavos: res.costo_centavos,
                alicuota_iva_bps: res.alicuota_iva_bps,
                nota: notaLinea,
                permite_decimales: prodEnMemoria?.permite_decimales,
                paso_milli: prodEnMemoria?.paso_milli ?? res.cantidad_milli,
                stock_milli: stockTotal ?? undefined,
                controla_stock: controlaStk,
                es_combo: esCombo,
                permitir_stock_negativo: permitirNeg,
              },
            ];
        await persistir(nuevas);
        setLineaFlashId(nuevaLineaId);
        reproducirBeepEscaner(avisoStockBajo ? "warn" : "ok", cfgHid.sonido_habilitado);
        if (lineaFlashTimerRef.current !== null) {
          window.clearTimeout(lineaFlashTimerRef.current);
        }
        lineaFlashTimerRef.current = window.setTimeout(() => {
          setLineaFlashId(null);
          lineaFlashTimerRef.current = null;
        }, 900);
        notificar({
          id: "pos-codigo-agregado",
          tono: "exito",
          texto: `${res.nombre} (+${formatearMilesimasEs(cantidadSumar)} ${res.unidad})${notaLinea ? ` · ${notaLinea}` : ""}`,
        });
      } catch (err) {
        reproducirBeepEscaner("error", cfgHid.sonido_habilitado);
        notificar({
          id: "pos-codigo-error",
          tono: "error",
          texto: extraerMensajeError(err, `Error al leer el código “${codigo}”.`),
        });
      }
    },
    [
      cargarInicial,
      cfgHid.sonido_habilitado,
      claveSesion,
      estadoTurno,
      irACaja,
      persistir,
      productosPorId,
      puedeAltaRapida,
    ],
  );

  return { ...modelo, limpiarFiltrosPos, listaActiva, lineasConLista, calculo, clienteSeleccionado, alertaRg5700, faltaClienteRequerido, abonadoCentavos, vueltoOFaltante, billetesRapidos, persistir, agregarProducto, cambiarCantidadLinea, fijarCantidadLinea, ajustarLineaAStock, cambiarNotaLinea, seleccionarVarianteLinea, seleccionarSerieLinea, procesarCodigoEscaneado };
}

export type PanelPosAccionesModelo = ReturnType<typeof usePanelPosAcciones>;
