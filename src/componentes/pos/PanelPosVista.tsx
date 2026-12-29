import type { PanelPosEfectosModelo } from "./usePanelPosEfectos";
import { ModalComprobante } from "../comprobantes/ModalComprobante";

import { ModalSupervisor } from "../ModalSupervisor";

import { ModalAltaRapidaPos } from "./ModalAltaRapidaPos";

import { PosCatalogo } from "./PosCatalogo";

import { PosFooterCobro } from "./PosFooterCobro";

import { PosTicketHeader, PosTicketLineas } from "./PosTicket";

import { centavosAInputEs, quitarClaveDraft } from "./posCalculos";

import { DialogoConfirmacion } from "../ui/DialogoConfirmacion";

import { ModalCobroDigital } from "../ui/ModalCobroDigital";

import { notificar } from "../../lib/avisos";

import { formatearCentavosEs, parsearBpsEs, parsearCentavosEs } from "../../lib/dinero";

import { emitirDatosActualizados } from "../../lib/navegacion";

import { imprimirVentaTicket } from "../../lib/reportes_impresion";

import { enEntornoTauri } from "../../lib/tauri";

import { limpiarIdempotenciaVenta } from "../../lib/transacciones";

export function PanelPosVista({ modelo }: { modelo: PanelPosEfectosModelo }) {
  const { perfil, listasActivas, combosActivos, balanzaActiva, variantesActivas, seriesActivas, cuentasCorrientesActivas, puedeDescuento, enTauri, busqueda, setBusqueda, vistaPos, setVistaPos, categoriaFiltroId, setCategoriaFiltroId, ocultarSinStock, setOcultarSinStock, soloBajoStock, setSoloBajoStock, soloCombos, setSoloCombos, soloPesables, setSoloPesables, ordenPos, setOrdenPos, categorias, alicuotasIva, productos, setProductos, medios, listasPrecios, listaPrecioId, setListaPrecioId, lineas, esperas, descuentoTexto, setDescuentoTexto, clienteId, setClienteId, nota, setNota, setPresupuestoId, tramos, setTramos, abonadoTexto, setAbonadoTexto, tokenAutorizacion, setTokenAutorizacion, autorizadoPor, setAutorizadoPor, modalSupAbierto, setModalSupAbierto, ultimaVenta, modalCompAbierto, setModalCompAbierto, cobroModal, setCobroModal, confirmarVaciar, setConfirmarVaciar, esperaABorrar, setEsperaABorrar, notaAbierta, setNotaAbierta, cantidadesDraft, setCantidadesDraft, lineaFlashId, thumbs, variantesPorProducto, seriesPorProducto, turnoActivo, estadoTurno, altaCodigo, setAltaCodigo, searchRef, clienteRef, descRef, cobrarBtnRef, descTimerRef, notaTimerRef, focoTimerRef, cobrando, generandoCobro, vistaMovilPos, setVistaMovilPos, lineasRef, claveSesion, errorDescuento, descuentoBps, irACaja, persistirPrefPos, cargarCatalogoPos, solicitarVariantes, solicitarSeries, productosPorId, cantidadEnTicketPorId, stockRestanteDe, lineasConExcesoStock, opcionesCategorias, productosVisibles, filtrosActivosPos, limpiarFiltrosPos, listaActiva, lineasConLista, calculo, alertaRg5700, faltaClienteRequerido, abonadoCentavos, vueltoOFaltante, billetesRapidos, persistir, agregarProducto, cambiarCantidadLinea, fijarCantidadLinea, ajustarLineaAStock, cambiarNotaLinea, seleccionarVarianteLinea, seleccionarSerieLinea, manejarBuscar, manejarGenerarCobroDigital, manejarCobrar, manejarAparcar, manejarRetomarEspera, manejarDescartarEspera, manejarGuardarPresupuesto, opcionesClientes, crearClienteRapido } = modelo;
  return (
    <div className={`pos-shell movil-${vistaMovilPos}`}>
      <div className="pos-mobile-tabs" role="tablist" aria-label="Vista del punto de venta">
        <button
          type="button"
          role="tab"
          aria-selected={vistaMovilPos === "catalogo"}
          className={`btn btn-sm ${vistaMovilPos === "catalogo" ? "btn-primario" : ""}`}
          onClick={() => setVistaMovilPos("catalogo")}
        >
          Catálogo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={vistaMovilPos === "ticket"}
          className={`btn btn-sm ${vistaMovilPos === "ticket" ? "btn-primario" : ""}`}
          onClick={() => setVistaMovilPos("ticket")}
        >
          Ticket ({lineas.length})
        </button>
      </div>

      <PosCatalogo
        searchRef={searchRef}
        busqueda={busqueda}
        onBusquedaChange={setBusqueda}
        onBuscarSubmit={(e) => void manejarBuscar(e)}
        categoriaFiltroId={categoriaFiltroId}
        opcionesCategorias={opcionesCategorias}
        onCategoriaChange={(val) => {
          setCategoriaFiltroId(val);
          void cargarCatalogoPos(busqueda, val, ocultarSinStock);
        }}
        vistaPos={vistaPos}
        onVistaPosChange={(v) => {
          setVistaPos(v);
          persistirPrefPos({ vistaPos: v });
        }}
        ordenPos={ordenPos}
        onOrdenPosChange={(siguiente) => {
          setOrdenPos(siguiente);
          persistirPrefPos({ ordenPos: siguiente });
        }}
        ocultarSinStock={ocultarSinStock}
        onOcultarSinStockChange={(v) => {
          setOcultarSinStock(v);
          persistirPrefPos({ ocultarSinStock: v });
          void cargarCatalogoPos(busqueda, categoriaFiltroId, v);
        }}
        soloBajoStock={soloBajoStock}
        onSoloBajoStockChange={setSoloBajoStock}
        combosActivos={combosActivos}
        soloCombos={soloCombos}
        onSoloCombosChange={setSoloCombos}
        balanzaActiva={balanzaActiva}
        soloPesables={soloPesables}
        onSoloPesablesChange={setSoloPesables}
        filtrosActivosPos={filtrosActivosPos}
        onLimpiarFiltros={limpiarFiltrosPos}
        totalCatalogoCargado={productos.length}
        productosVisibles={productosVisibles}
        lineas={lineas}
        cantidadEnTicketPorId={cantidadEnTicketPorId}
        thumbs={thumbs}
        listaActiva={listaActiva}
        stockRestanteDe={stockRestanteDe}
        onAgregarProducto={(p) => void agregarProducto(p)}
        esperas={esperas}
        onRetomarEspera={(id) => void manejarRetomarEspera(id)}
        onSolicitarBorrarEspera={(es) => setEsperaABorrar(es)}
      />

      <section className="pos-der" aria-label="Ticket actual">
        <PosTicketHeader
          cantidadLineas={lineas.length}
          estadoTurno={estadoTurno}
          enTauri={enTauri}
          turnoId={turnoActivo?.id ?? null}
          notaAbierta={notaAbierta}
          tieneNota={Boolean(nota.trim())}
          puedeReimprimir={ultimaVenta !== null}
          onAbrirCaja={irACaja}
          onToggleNota={() => setNotaAbierta((v) => !v)}
          onVaciar={() => setConfirmarVaciar(true)}
          onAparcar={() => void manejarAparcar()}
          onGuardarPresupuesto={() => void manejarGuardarPresupuesto()}
          onReimprimir={() => setModalCompAbierto(true)}
        />

        <PosTicketLineas
          lineas={lineas}
          lineasConLista={lineasConLista}
          productosPorId={productosPorId}
          lineasConExcesoStock={lineasConExcesoStock}
          cantidadesDraft={cantidadesDraft}
          lineaFlashId={lineaFlashId}
          variantesActivas={variantesActivas}
          seriesActivas={seriesActivas}
          variantesPorProducto={variantesPorProducto}
          seriesPorProducto={seriesPorProducto}
          onSolicitarVariantes={solicitarVariantes}
          onSolicitarSeries={solicitarSeries}
          stockRestanteDe={stockRestanteDe}
          onCambiarCantidad={cambiarCantidadLinea}
          onDraftCantidadChange={(id, val) =>
            setCantidadesDraft((prev) => ({ ...prev, [id]: val }))
          }
          onFijarCantidad={fijarCantidadLinea}
          onDescartarDraftCantidad={(id) =>
            setCantidadesDraft((prev) => quitarClaveDraft(prev, id))
          }
          onAjustarAStock={ajustarLineaAStock}
          onEliminarLinea={(id) => {
            setCantidadesDraft((prev) => (id in prev ? quitarClaveDraft(prev, id) : prev));
            void persistir(lineasRef.current.filter((x) => x.linea_id !== id));
          }}
          onCambiarNotaLinea={cambiarNotaLinea}
          onSeleccionarVarianteLinea={seleccionarVarianteLinea}
          onSeleccionarSerieLinea={seleccionarSerieLinea}
        />

        <PosFooterCobro
          clienteRef={clienteRef}
          descRef={descRef}
          cobrarBtnRef={cobrarBtnRef}
          notaAbierta={notaAbierta}
          nota={nota}
          onNotaChange={(txt) => {
            limpiarIdempotenciaVenta(claveSesion);
            setNota(txt);
            if (notaTimerRef.current !== null) window.clearTimeout(notaTimerRef.current);
            notaTimerRef.current = window.setTimeout(() => {
              notaTimerRef.current = null;
              void persistir(lineasRef.current, descuentoBps, clienteId, txt);
            }, 300);
          }}
          onNotaBlur={() => {
            if (notaTimerRef.current !== null) {
              window.clearTimeout(notaTimerRef.current);
              notaTimerRef.current = null;
            }
            void persistir(lineasRef.current, descuentoBps, clienteId, nota);
          }}
          opcionesClientes={opcionesClientes}
          clienteId={clienteId}
          onCrearClienteRapido={(txt) => void crearClienteRapido(txt)}
          onClienteChange={(next) => {
            setClienteId(next);
            void persistir(lineasRef.current, descuentoBps, next, nota);
          }}
          descuentoTexto={descuentoTexto}
          puedeDescuento={puedeDescuento}
          tokenAutorizacion={tokenAutorizacion}
          autorizadoPor={autorizadoPor}
          errorDescuento={errorDescuento}
          onDescuentoChange={(txt) => {
            limpiarIdempotenciaVenta(claveSesion);
            setDescuentoTexto(txt);
            if (descTimerRef.current !== null) window.clearTimeout(descTimerRef.current);
            const limpio = txt.trim();
            const bps = limpio === "" ? 0 : parsearBpsEs(limpio, false);
            if (bps !== null && bps <= 10_000) {
              descTimerRef.current = window.setTimeout(() => {
                descTimerRef.current = null;
                void persistir(lineasRef.current, bps, clienteId, nota);
              }, 280);
            }
          }}
          onDescuentoBlur={() => {
            if (descTimerRef.current !== null) {
              window.clearTimeout(descTimerRef.current);
              descTimerRef.current = null;
            }
            const limpio = descuentoTexto.trim();
            const bps = limpio === "" ? 0 : parsearBpsEs(limpio, false);
            if (bps !== null && bps <= 10_000) {
              void persistir(lineasRef.current, bps, clienteId, nota);
            }
          }}
          onAbrirSupervisor={() => setModalSupAbierto(true)}
          listasActivas={listasActivas}
          listasPrecios={listasPrecios}
          listaPrecioId={listaPrecioId}
          onListaPrecioChange={(id) => {
            limpiarIdempotenciaVenta(claveSesion);
            setListaPrecioId(id);
          }}
          tramos={tramos}
          medios={medios}
          calculo={calculo}
          onCambiarCodigoTramo={(tramoId, codigo) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, codigo, cuotas: 1 } : x)),
            );
          }}
          onCambiarMontoTramo={(tramoId, montoTexto) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, montoTexto } : x)),
            );
          }}
          onCambiarCuotasTramo={(tramoId, cuotas) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => prev.map((x) => (x.id === tramoId ? { ...x, cuotas } : x)));
          }}
          onCambiarReferenciaTramo={(tramoId, referencia) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === tramoId ? { ...x, referencia } : x)),
            );
          }}
          onEliminarTramo={(tramoId) => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => prev.filter((x) => x.id !== tramoId));
          }}
          onAgregarTramo={() => {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) => [
              ...prev,
              {
                id: `p-${Date.now()}`,
                codigo: medios[1]?.codigo ?? medios[0]?.codigo ?? "qr",
                montoTexto: "",
                cuotas: 1,
                referencia: "",
              },
            ]);
          }}
          onCompletarResto={() => {
            const last = tramos[tramos.length - 1];
            if (!last || calculo.faltanteParaUltimoTramo <= 0) return;
            const actual = parsearCentavosEs(last.montoTexto) ?? 0;
            const nuevo = actual + calculo.faltanteParaUltimoTramo;
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) => (x.id === last.id ? { ...x, montoTexto: centavosAInputEs(nuevo) } : x)),
            );
          }}
          generandoCobro={generandoCobro}
          onGenerarCobroDigital={(tramoId) => void manejarGenerarCobroDigital(tramoId)}
          abonadoTexto={abonadoTexto}
          abonadoCentavos={abonadoCentavos}
          vueltoOFaltante={vueltoOFaltante}
          billetesRapidos={billetesRapidos}
          onAbonadoChange={(v) => {
            limpiarIdempotenciaVenta(claveSesion);
            setAbonadoTexto(v);
          }}
          alertaRg5700={alertaRg5700}
          faltaClienteRequerido={faltaClienteRequerido}
          cuentasCorrientesActivas={cuentasCorrientesActivas}
          enTauri={enTauri}
          estadoTurno={estadoTurno}
          onAbrirCaja={irACaja}
          cobrando={cobrando}
          hayExcesoStock={lineasConExcesoStock.size > 0}
          onCobrar={() => void manejarCobrar()}
        />
      </section>

      <div className="pos-mobile-bar">
        <div className="pos-flex-1-min0">
          <div className="pos-mobile-bar-etiqueta">Total ({lineas.length})</div>
          <div className="mono pos-mobile-bar-monto">
            {formatearCentavosEs(calculo.totalNeto)}
          </div>
        </div>
        {vistaMovilPos === "catalogo" ? (
          <button
            type="button"
            className="btn btn-primario btn-sm"
            onClick={() => setVistaMovilPos("ticket")}
          >
            Ver ticket / Cobrar
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primario btn-sm"
            disabled={
              cobrando ||
              lineasConExcesoStock.size > 0 ||
              lineas.length === 0 ||
              Boolean(errorDescuento) ||
              calculo.pagoMixtoDescuadrado ||
              faltaClienteRequerido
            }
            onClick={() => void manejarCobrar()}
          >
            {cobrando
              ? "Cobrando…"
              : errorDescuento
                ? "Revisar desc."
                : calculo.pagoMixtoDescuadrado
                  ? "Ajustar pagos"
                  : faltaClienteRequerido
                    ? "Elegir cliente"
                    : "Cobrar"}
          </button>
        )}
      </div>

      <ModalComprobante
        abierto={modalCompAbierto}
        datos={ultimaVenta}
        anchoInicial={perfil.ancho_ticket}
        titulo={ultimaVenta ? `Comprobante #${ultimaVenta.id}` : "Comprobante"}
        onCerrar={() => setModalCompAbierto(false)}
        onImprimirDirecto={
          enEntornoTauri() && ultimaVenta
            ? (ancho, esCambio) => imprimirVentaTicket(ultimaVenta.id, ancho, esCambio)
            : undefined
        }
      />

      <ModalAltaRapidaPos
        codigo={altaCodigo}
        categorias={categorias}
        alicuotasIva={alicuotasIva}
        permitirStockNegativo={productos[0]?.permitir_stock_negativo ?? false}
        onCerrar={() => setAltaCodigo(null)}
        onCreado={async (nuevoPos) => {
          setProductos((prev) => [nuevoPos, ...prev.filter((x) => x.id !== nuevoPos.id)]);
          await persistir([
            ...lineasRef.current,
            {
              linea_id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              producto_id: nuevoPos.id,
              sku: nuevoPos.sku,
              nombre: nuevoPos.nombre,
              variante: "",
              unidad: nuevoPos.unidad,
              cantidad_milli: 1000,
              precio_unit_centavos: nuevoPos.precio_centavos,
              precio_orig_centavos: nuevoPos.precio_centavos,
              costo_unit_centavos: nuevoPos.costo_centavos,
              alicuota_iva_bps: nuevoPos.alicuota_iva_bps,
              nota: "",
              permite_decimales: nuevoPos.permite_decimales,
              paso_milli: nuevoPos.paso_milli,
              stock_milli: nuevoPos.stock_milli,
              controla_stock: nuevoPos.controla_stock,
              es_combo: nuevoPos.es_combo,
              permitir_stock_negativo: nuevoPos.permitir_stock_negativo,
            },
          ]);
          emitirDatosActualizados("pos");
          notificar({
            id: "pos-alta-ok",
            tono: "exito",
            texto: `“${nuevoPos.nombre}” creado y sumado al ticket.`,
          });
        }}
      />

      <ModalCobroDigital
        abierto={cobroModal !== null}
        titulo={cobroModal?.titulo ?? "Cobro digital"}
        montoCentavos={cobroModal?.monto ?? 0}
        payload={cobroModal?.payload ?? ""}
        geometria={cobroModal?.geo ?? null}
        cobroInicial={cobroModal?.cobro ?? null}
        tramoMixto={cobroModal?.tramoMixto}
        onAprobado={(cobroAprobado) => {
          const tramoDestino = cobroModal?.tramoId;
          if (tramoDestino) {
            limpiarIdempotenciaVenta(claveSesion);
            setTramos((prev) =>
              prev.map((x) =>
                x.id === tramoDestino
                  ? {
                      ...x,
                      referencia: cobroAprobado.external_reference || String(cobroAprobado.id),
                    }
                  : x,
              ),
            );
          }
          notificar({
            id: "pos-cobro-aprobado",
            tono: "exito",
            texto: `Pago digital aprobado (${formatearCentavosEs(cobroAprobado.monto_centavos)}). Listo para confirmar la venta.`,
          });
          setCobroModal(null);
          if (focoTimerRef.current !== null) window.clearTimeout(focoTimerRef.current);
          focoTimerRef.current = window.setTimeout(() => {
            cobrarBtnRef.current?.focus();
            focoTimerRef.current = null;
          }, 0);
        }}
        onCerrar={() => setCobroModal(null)}
      />

      <DialogoConfirmacion
        abierto={confirmarVaciar}
        titulo="Vaciar ticket"
        descripcion={`Se quitarán ${lineas.length} ${lineas.length === 1 ? "producto" : "productos"} del ticket actual.`}
        etiquetaConfirmar="Vaciar ticket"
        peligroso
        onConfirmar={() => {
          setConfirmarVaciar(false);
          setDescuentoTexto("0");
          setClienteId(null);
          setListaPrecioId(null);
          setTokenAutorizacion(null);
          setAutorizadoPor(null);
          setNota("");
          setNotaAbierta(false);
          setPresupuestoId(null);
          setAbonadoTexto("");
          setCantidadesDraft({});
          void persistir([], 0, null, "", null);
          notificar({ id: "pos-ticket-vaciado", tono: "info", texto: "Ticket vaciado." });
        }}
        onCancelar={() => setConfirmarVaciar(false)}
      />

      <DialogoConfirmacion
        abierto={esperaABorrar !== null}
        titulo="Descartar ticket en espera"
        descripcion={
          esperaABorrar
            ? `Se eliminará “${esperaABorrar.etiqueta}” (${esperaABorrar.estado.lineas.length} ${esperaABorrar.estado.lineas.length === 1 ? "producto" : "productos"}).`
            : ""
        }
        etiquetaConfirmar="Descartar espera"
        peligroso
        onConfirmar={() => {
          const objetivo = esperaABorrar;
          setEsperaABorrar(null);
          if (objetivo) void manejarDescartarEspera(objetivo);
        }}
        onCancelar={() => setEsperaABorrar(null)}
      />

      <ModalSupervisor
        abierto={modalSupAbierto}
        permiso="pos.discount"
        titulo="Autorizar descuento"
        descripcion="Ingresá las credenciales de un supervisor para habilitar el descuento en este ticket."
        onAutorizado={(res) => {
          setTokenAutorizacion(res.token_autorizacion);
          setAutorizadoPor(res.supervisor_nombre);
          setModalSupAbierto(false);
          notificar({
            id: "pos-auth-ok",
            tono: "exito",
            texto: `Descuento autorizado por ${res.supervisor_nombre}.`,
          });
        }}
        onCerrar={() => setModalSupAbierto(false)}
      />
    </div>
  );
}
