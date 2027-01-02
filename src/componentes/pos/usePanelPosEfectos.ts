/* eslint-disable react-hooks/exhaustive-deps -- refs y setters del modelo son estables (useRef/useState); se conservan las dependencias originales del componente. */

import type { PanelPosAccionesModelo } from "./usePanelPosAcciones";
import { useCallback, useEffect, useMemo, type FormEvent } from "react";

import { aplicarListaPrecio, esCodigoCobroDigital } from "./posCalculos";

import { crearIntencionMercadopagoPoint, crearOrdenMercadopagoQr, generarQrCobro } from "../../lib/arca";

import { notificar } from "../../lib/avisos";

import { useEscanerHidGlobal } from "../../lib/escanerHid";

import { suscribirLecturasMoviles } from "../../lib/escaner_movil";

import { formatearBpsEs, formatearCentavosEs, parsearCentavosEs } from "../../lib/dinero";

import { comprobanteDtoADatos, ventaAComprobante } from "../../lib/impresion_helpers";

import { extraerMensajeError } from "../../lib/ipc";

import { emitirDatosActualizados } from "../../lib/navegacion";

import { obtenerComprobanteVenta } from "../../lib/reportes_impresion";

import { enEntornoTauri } from "../../lib/tauri";

import { aparcarCarrito, confirmarVenta, descartarCarritoEspera, guardarCliente, guardarPresupuesto, limpiarIdempotenciaVenta, retomarCarrito, type CarritoEspera } from "../../lib/transacciones";

import { calcularTotalLinea } from "../../lib/dinero";

export function usePanelPosEfectos(modelo: PanelPosAccionesModelo) {
  const { perfil, listasActivas, cuentasCorrientesActivas, puedeDescuento, cfgHid, colaEscanerRef, busqueda, categoriaFiltroId, ocultarSinStock, medios, clientes, setClientes, listaPrecioId, setListaPrecioId, setLineas, setEsperas, setDescuentoTexto, clienteId, setClienteId, nota, setNota, presupuestoId, setPresupuestoId, tramos, setTramos, abonadoTexto, setAbonadoTexto, tokenAutorizacion, setTokenAutorizacion, setAutorizadoPor, setModalSupAbierto, ultimaVenta, setUltimaVenta, setModalCompAbierto, setCobroModal, setNotaAbierta, setCantidadesDraft, estadoTurno, setVentaToastPendiente, setFocoBusquedaPendiente, searchRef, clienteRef, descRef, descTimerRef, notaTimerRef, notaLineaTimerRef, setCobrando, cobrandoRef, setGenerandoCobro, generandoCobroRef, lineasRef, claveSesion, errorDescuento, descuentoBps, irACaja, cargarCatalogoPos, cargarInicial, lineasConExcesoStock, listaActiva, calculo, faltaClienteRequerido, abonadoCentavos, persistir, procesarCodigoEscaneado } = modelo;
  const manejarCodigoEscaneado = useCallback(
    (codigo: string) => {
      void colaEscanerRef.current.encolar(() => procesarCodigoEscaneado(codigo));
    },
    [procesarCodigoEscaneado],
  );

  useEscanerHidGlobal(manejarCodigoEscaneado, {
    activo: true,
    prefijo: cfgHid.prefijo,
    sufijo: cfgHid.sufijo,
    terminador: cfgHid.terminador,
    maxIntervaloMs: cfgHid.tolerancia_ms,
    usarMapaUs: cfgHid.usar_mapa_us,
  });

  useEffect(
    () =>
      suscribirLecturasMoviles((lectura) => {
        if (lectura.modo === "pos_venta") {
          manejarCodigoEscaneado(lectura.codigo);
        }
      }),
    [manejarCodigoEscaneado],
  );

  async function manejarBuscar(ev: FormEvent) {
    ev.preventDefault();
    await cargarCatalogoPos(busqueda, categoriaFiltroId, ocultarSinStock);
  }

  const manejarGenerarCobroDigital = useCallback(
    async (tramoId: string) => {
      if (generandoCobroRef.current) return;
      if (enEntornoTauri() && estadoTurno === "cerrada") {
        notificar({
          id: "pos-cobro-caja-cerrada",
          tono: "error",
          texto: "Abrí un turno de caja antes de generar un cobro digital.",
          accion: { etiqueta: "Abrir caja", onClick: irACaja },
        });
        return;
      }
      const tramo = tramos.find((t) => t.id === tramoId && esCodigoCobroDigital(t.codigo));
      if (!tramo) return;

      const monto =
        tramos.length === 1 ? calculo.totalNeto : parsearCentavosEs(tramo.montoTexto);
      if (monto === null || monto <= 0) {
        notificar({
          id: "pos-cobro-monto-vacio",
          tono: "error",
          texto:
            tramos.length > 1
              ? "Ingresá un monto mayor a cero en el tramo digital antes de generar el cobro."
              : "El total debe ser mayor a cero para generar el cobro digital.",
        });
        return;
      }

      const ref = `POS-${Date.now()}`;
      generandoCobroRef.current = true;
      setGenerandoCobro(true);
      try {
        if (tramo.codigo.includes("point")) {
          const cobro = await crearIntencionMercadopagoPoint({
            monto_centavos: monto,
            referencia: ref,
            descripcion: "Venta en mostrador",
          });
          setCobroModal({
            titulo: "Cobro con Mercado Pago Point",
            monto,
            payload: cobro.qr_payload,
            geo: cobro.qr_geometria,
            cobro,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        } else if (tramo.codigo.includes("mercado") || tramo.codigo.includes("mp")) {
          const cobro = await crearOrdenMercadopagoQr({
            monto_centavos: monto,
            referencia: ref,
            descripcion: "Venta en mostrador",
          });
          setCobroModal({
            titulo: "Cobro con Mercado Pago QR",
            monto,
            payload: cobro.qr_payload,
            geo: cobro.qr_geometria,
            cobro,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        } else {
          const qr = await generarQrCobro(monto, ref);
          setCobroModal({
            titulo: "Cobro con QR Transferencias 3.0",
            monto,
            payload: qr.payload,
            geo: qr.qr_geometria,
            cobro: null,
            tramoId: tramo.id,
            tramoMixto: tramos.length > 1,
          });
        }
      } catch (err) {
        notificar({
          id: "pos-cobro-digital-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo generar el cobro digital."),
        });
      } finally {
        generandoCobroRef.current = false;
        setGenerandoCobro(false);
      }
    },
    [calculo.totalNeto, estadoTurno, irACaja, tramos],
  );

  const manejarCobrar = useCallback(async () => {
    if (cobrandoRef.current) return;
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-cobro",
        tono: "info",
        texto: "El cobro se confirma desde la aplicación de escritorio.",
      });
      return;
    }
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-ticket-vacio",
        tono: "error",
        texto: "Agregá al menos un producto al ticket.",
      });
      return;
    }
    if (lineasConExcesoStock.size > 0) {
      notificar({
        id: "pos-exceso-stock",
        tono: "error",
        texto: "Hay productos en el ticket que superan el stock disponible. Ajustalos antes de cobrar.",
      });
      return;
    }
    if (errorDescuento) {
      notificar({ id: "pos-error-desc", tono: "error", texto: errorDescuento });
      descRef.current?.focus();
      return;
    }
    if (calculo.pagoMixtoDescuadrado) {
      notificar({
        id: "pos-pago-descuadrado",
        tono: "error",
        texto: calculo.hayTramoInvalido
          ? "Revisá los importes de los medios de pago."
          : calculo.excedenteMulti > 0
            ? `Los pagos exceden el total por ${formatearCentavosEs(calculo.excedenteMulti)}.`
            : `Falta cubrir ${formatearCentavosEs(calculo.faltanteParaUltimoTramo)} en los medios de pago.`,
      });
      return;
    }
    if (faltaClienteRequerido) {
      notificar({
        id: "pos-requiere-cliente",
        tono: "error",
        texto: !cuentasCorrientesActivas
          ? "El módulo de Cuentas Corrientes está desactivado en Configuración."
          : "Seleccioná un cliente para cobrar con este medio de pago.",
      });
      clienteRef.current?.querySelector("input")?.focus();
      return;
    }
    if (calculo.hayEfectivo && calculo.montoEfectivo > 0) {
      if (abonadoTexto.trim() !== "" && abonadoCentavos === null) {
        notificar({
          id: "pos-efectivo-invalido",
          tono: "error",
          texto: "El importe abonado en efectivo no es válido.",
        });
        return;
      }
      if (abonadoCentavos !== null && abonadoCentavos > 0 && abonadoCentavos < calculo.montoEfectivo) {
        notificar({
          id: "pos-efectivo-insuficiente",
          tono: "error",
          texto: "El efectivo abonado no cubre la porción en efectivo.",
        });
        return;
      }
    }
    if (descuentoBps > 0 && !puedeDescuento && !tokenAutorizacion) {
      setModalSupAbierto(true);
      notificar({
        id: "pos-auth-desc",
        tono: "info",
        texto: "Necesitás autorización de un supervisor para aplicar el descuento.",
      });
      return;
    }

    if (descTimerRef.current !== null) {
      window.clearTimeout(descTimerRef.current);
      descTimerRef.current = null;
    }
    if (notaTimerRef.current !== null) {
      window.clearTimeout(notaTimerRef.current);
      notaTimerRef.current = null;
    }
    if (notaLineaTimerRef.current !== null) {
      window.clearTimeout(notaLineaTimerRef.current);
      notaLineaTimerRef.current = null;
    }

    const codigoPrincipal = tramos[0]?.codigo || medios[0]?.codigo || "";
    if (tramos.length === 1 && !codigoPrincipal) {
      notificar({
        id: "pos-sin-medio-pago",
        tono: "error",
        texto: "No hay medios de pago activos configurados.",
      });
      return;
    }
    const pagos =
      tramos.length === 1
        ? [
            {
              medio_pago_codigo: codigoPrincipal,
              monto_centavos: calculo.totalNeto,
              cuotas: tramos[0]?.cuotas ?? 1,
              referencia: tramos[0]?.referencia ?? "",
            },
          ]
        : tramos.map((t) => ({
            medio_pago_codigo: t.codigo,
            monto_centavos: parsearCentavosEs(t.montoTexto) ?? 0,
            cuotas: t.cuotas,
            referencia: t.referencia,
          }));
    const abonado = calculo.hayEfectivo ? (abonadoCentavos ?? 0) : 0;

    cobrandoRef.current = true;
    setCobrando(true);
    try {
      const venta = await confirmarVenta({
        items: lineasRef.current.map((l) => {
          const base = l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
          return {
            producto_id: l.producto_id,
            variante_id: l.variante_id ?? null,
            serie_id: l.serie_id ?? null,
            series: l.serie_id ? [] : l.serie ? [l.serie] : [],
            sku: l.sku,
            nombre: l.nombre,
            variante: l.variante,
            unidad: l.unidad,
            cantidad_milli: l.cantidad_milli,
            precio_unit_centavos: aplicarListaPrecio(base, listaActiva),
            costo_unit_centavos: l.costo_unit_centavos,
            alicuota_iva_bps: l.alicuota_iva_bps,
            nota: l.nota,
          };
        }),
        pagos,
        descuento_bps: descuentoBps,
        cliente_id: clienteId,
        lista_precio_id: listasActivas ? listaPrecioId : null,
        abonado_centavos: abonado,
        nota,
        presupuesto_origen_id: presupuestoId,
        clave_sesion_carrito: claveSesion,
        token_autorizacion: tokenAutorizacion,
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      setListaPrecioId(null);
      setCantidadesDraft({});
      setAbonadoTexto("");
      setNotaAbierta(false);
      setTramos([
        {
          id: "p-1",
          codigo: medios[0]?.codigo ?? "",
          montoTexto: "",
          cuotas: 1,
          referencia: "",
        },
      ]);
      try {
        const dto = await obtenerComprobanteVenta(venta.id);
        setUltimaVenta(comprobanteDtoADatos(dto, "venta"));
      } catch {
        setUltimaVenta(ventaAComprobante(venta, perfil, "venta"));
      }
      await cargarInicial();
      emitirDatosActualizados("pos");
      setFocoBusquedaPendiente(true);
      setVentaToastPendiente(
        venta.advertencia_impresion
          ? {
              tono: "aviso",
              texto: `Venta #${venta.id} cobrada (${formatearCentavosEs(venta.total_centavos)}). Impresión: ${venta.advertencia_impresion}`,
            }
          : {
              tono: "exito",
              texto: `Venta #${venta.id} cobrada: ${formatearCentavosEs(venta.total_centavos)}`,
            },
      );
    } catch (err) {
      notificar({
        id: "pos-venta-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo confirmar la venta."),
        accion:
          estadoTurno === "cerrada" ? { etiqueta: "Abrir caja", onClick: irACaja } : undefined,
      });
    } finally {
      cobrandoRef.current = false;
      setCobrando(false);
    }
  }, [
    abonadoCentavos,
    calculo,
    cargarInicial,
    claveSesion,
    clienteId,
    cuentasCorrientesActivas,
    descuentoBps,
    errorDescuento,
    estadoTurno,
    faltaClienteRequerido,
    irACaja,
    lineasConExcesoStock,
    listaActiva,
    listaPrecioId,
    listasActivas,
    medios,
    nota,
    perfil,
    presupuestoId,
    puedeDescuento,
    tokenAutorizacion,
    tramos,
  ]);

  const manejarAparcar = useCallback(async () => {
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-espera-vacio",
        tono: "info",
        texto: "Agregá productos antes de dejar un ticket en espera.",
      });
      return;
    }
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-espera",
        tono: "info",
        texto: "Dejar tickets en espera está disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      const res = await aparcarCarrito(
        "",
        {
          lineas: lineasRef.current,
          descuento_bps: descuentoBps,
          cliente_id: clienteId,
          nota,
          presupuesto_origen_id: presupuestoId,
        },
        claveSesion,
      );
      lineasRef.current = res.activo.lineas;
      setLineas(res.activo.lineas);
      setEsperas(res.esperas);
      setDescuentoTexto(
        res.activo.descuento_bps === 0
          ? "0"
          : formatearBpsEs(res.activo.descuento_bps, 2).replace("%", ""),
      );
      setClienteId(res.activo.cliente_id);
      setNota(res.activo.nota);
      setNotaAbierta(false);
      setPresupuestoId(res.activo.presupuesto_origen_id);
      setListaPrecioId(null);
      setCantidadesDraft({});
      setAbonadoTexto("");
      limpiarIdempotenciaVenta(claveSesion);
      notificar({ id: "pos-espera-ok", tono: "exito", texto: "Ticket dejado en espera." });
    } catch (err) {
      notificar({
        id: "pos-espera-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo dejar el ticket en espera."),
      });
    }
  }, [claveSesion, clienteId, descuentoBps, nota, presupuestoId]);

  const manejarRetomarEspera = useCallback(
    async (esperaId: number) => {
      try {
        const res = await retomarCarrito(esperaId, claveSesion);
        lineasRef.current = res.activo.lineas;
        setLineas(res.activo.lineas);
        setEsperas(res.esperas);
        setDescuentoTexto(
          res.activo.descuento_bps === 0
            ? "0"
            : formatearBpsEs(res.activo.descuento_bps, 2).replace("%", ""),
        );
        setClienteId(res.activo.cliente_id);
        setNota(res.activo.nota);
        setNotaAbierta(Boolean(res.activo.nota.trim()));
        setPresupuestoId(res.activo.presupuesto_origen_id);
        setListaPrecioId(null);
        setCantidadesDraft({});
        setAbonadoTexto("");
        limpiarIdempotenciaVenta(claveSesion);
      } catch (err) {
        notificar({
          id: "pos-retomar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo retomar el ticket."),
        });
      }
    },
    [claveSesion],
  );

  // Descarta una espera de forma atómica sin tocar el ticket activo (A2).
  const manejarDescartarEspera = useCallback(
    async (espera: CarritoEspera) => {
      try {
        const resFinal = await descartarCarritoEspera(espera.id, claveSesion);
        setEsperas(resFinal.esperas);
        notificar({
          id: "pos-espera-borrada",
          tono: "info",
          texto: `Ticket en espera “${espera.etiqueta}” descartado.`,
        });
      } catch (err) {
        notificar({
          id: "pos-espera-borrar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo descartar el ticket en espera."),
        });
      }
    },
    [claveSesion],
  );

  const manejarGuardarPresupuesto = useCallback(async () => {
    if (lineasRef.current.length === 0) {
      notificar({
        id: "pos-presup-vacio",
        tono: "info",
        texto: "Agregá productos antes de guardar un presupuesto.",
      });
      return;
    }
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-presup",
        tono: "info",
        texto: "Guardar presupuestos está disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      await guardarPresupuesto({
        id: null,
        valido_dias: 7,
        cliente_id: clienteId,
        descuento_bps: descuentoBps,
        nota,
        token_autorizacion: tokenAutorizacion,
        items: lineasRef.current.map((l) => {
          const base = l.precio_orig_centavos > 0 ? l.precio_orig_centavos : l.precio_unit_centavos;
          const precioUnit = aplicarListaPrecio(base, listaActiva);
          return {
            producto_id: l.producto_id,
            variante_id: l.variante_id ?? null,
            serie_id: l.serie_id ?? null,
            sku: l.sku,
            nombre: l.nombre,
            variante: l.variante,
            unidad: l.unidad,
            cantidad_milli: l.cantidad_milli,
            precio_unit_centavos: precioUnit,
            costo_unit_centavos: l.costo_unit_centavos,
            alicuota_iva_bps: l.alicuota_iva_bps,
            total_linea_centavos: calcularTotalLinea(precioUnit, l.cantidad_milli),
          };
        }),
      });
      setTokenAutorizacion(null);
      setAutorizadoPor(null);
      emitirDatosActualizados("pos");
      notificar({ id: "pos-presup-ok", tono: "exito", texto: "Presupuesto guardado." });
    } catch (err) {
      notificar({
        id: "pos-presup-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo guardar el presupuesto."),
      });
    }
  }, [clienteId, descuentoBps, listaActiva, nota, tokenAutorizacion]);

  // Atajos del mostrador: F2, F4, F6, F8, F9, F10, F12
  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (ev.key === "F2") {
        ev.preventDefault();
        searchRef.current?.focus();
      } else if (ev.key === "F4") {
        ev.preventDefault();
        clienteRef.current?.querySelector("input")?.focus();
      } else if (ev.key === "F6") {
        ev.preventDefault();
        void manejarAparcar();
      } else if (ev.key === "F8") {
        ev.preventDefault();
        if (!puedeDescuento && !tokenAutorizacion) {
          setModalSupAbierto(true);
        } else {
          descRef.current?.focus();
        }
      } else if (ev.key === "F9") {
        ev.preventDefault();
        void manejarGuardarPresupuesto();
      } else if (ev.key === "F10") {
        ev.preventDefault();
        if (ultimaVenta) {
          setModalCompAbierto(true);
        } else {
          notificar({
            id: "pos-sin-ticket",
            tono: "info",
            texto: "Todavía no hay un comprobante reciente para reimprimir.",
          });
        }
      } else if (ev.key === "F12") {
        ev.preventDefault();
        if (cobrandoRef.current) return;
        void manejarCobrar();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    manejarAparcar,
    manejarCobrar,
    manejarGuardarPresupuesto,
    puedeDescuento,
    tokenAutorizacion,
    ultimaVenta,
  ]);

  const opcionesClientes = useMemo(
    () =>
      clientes.map((c) => ({
        valor: String(c.id),
        etiqueta: c.nombre,
        subtexto: c.documento || undefined,
        etiquetaExtra: c.saldo_centavos > 0 ? formatearCentavosEs(c.saldo_centavos) : undefined,
      })),
    [clientes],
  );

  async function crearClienteRapido(nombreNuevo: string) {
    if (!enEntornoTauri()) {
      notificar({
        id: "pos-preview-cliente",
        tono: "info",
        texto: "Alta rápida de clientes disponible en la aplicación de escritorio.",
      });
      return;
    }
    try {
      const creado = await guardarCliente({
        id: null,
        nombre: nombreNuevo,
        documento: "",
        condicion_iva: "consumidor_final",
        telefono: "",
        email: "",
        direccion: "",
        nota: "",
        limite_centavos: 0,
      });
      setClientes((prev) => [...prev, creado]);
      setClienteId(creado.id);
      void persistir(lineasRef.current, descuentoBps, creado.id, nota);
      notificar({
        id: "pos-cliente-creado",
        tono: "exito",
        texto: `Cliente “${creado.nombre}” creado.`,
      });
    } catch (err) {
      notificar({
        id: "pos-cliente-error",
        tono: "error",
        texto: extraerMensajeError(err, "No se pudo crear el cliente."),
      });
    }
  }

  return { ...modelo, manejarCodigoEscaneado, manejarBuscar, manejarGenerarCobroDigital, manejarCobrar, manejarAparcar, manejarRetomarEspera, manejarDescartarEspera, manejarGuardarPresupuesto, opcionesClientes, crearClienteRapido };
}

export type PanelPosEfectosModelo = ReturnType<typeof usePanelPosEfectos>;
