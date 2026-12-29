/**
 * Cliente tipado IPC para el core transaccional de ventas, caja, clientes y presupuestos.
 */

import { CLAVE_SESION_CARRITO_FALLBACK } from "./constantes";
import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

export interface MedioPago {
  id: number;
  codigo: string;
  nombre: string;
  tipo: string;
  ajuste_bps: number;
  impacta_caja_fisica: boolean;
  requiere_cliente: boolean;
  permite_cuotas: boolean;
  cuotas_csv: string;
  orden: number;
  activo: boolean;
}

export interface DenominacionEfectivo {
  id: number;
  valor_centavos: number;
  etiqueta: string;
  orden: number;
  activa: boolean;
}

export interface ProductoPos {
  id: number;
  sku: string;
  codigo_barras: string;
  nombre: string;
  variante: string;
  unidad: string;
  permite_decimales: boolean;
  paso_milli: number;
  precio_centavos: number;
  costo_centavos: number | null;
  stock_milli: number;
  controla_stock: boolean;
  alicuota_iva_bps: number;
  favorito: boolean;
  categoria_id?: number | null;
  categoria_nombre?: string;
  stock_min_milli?: number;
  es_combo?: boolean;
  es_pesable?: boolean;
  tiene_variantes?: boolean;
  permitir_stock_negativo?: boolean;
  imagen_hash?: string | undefined;
  imagen_alt?: string | undefined;
}

export interface LineaCarrito {
  linea_id: string;
  producto_id: number | null;
  variante_id?: number | null;
  serie_id?: number | null;
  serie?: string | undefined;
  sku: string;
  nombre: string;
  variante: string;
  unidad: string;
  cantidad_milli: number;
  precio_unit_centavos: number;
  precio_orig_centavos: number;
  costo_unit_centavos: number | null;
  alicuota_iva_bps: number;
  nota: string;
  /** Snapshot opcional para validar stock/decimales si el producto sale del tope inicial de 500. */
  permite_decimales?: boolean | undefined;
  paso_milli?: number | undefined;
  stock_milli?: number | undefined;
  controla_stock?: boolean | undefined;
  es_combo?: boolean | undefined;
  permitir_stock_negativo?: boolean | undefined;
}

export interface EstadoCarrito {
  lineas: LineaCarrito[];
  descuento_bps: number;
  cliente_id: number | null;
  nota: string;
  presupuesto_origen_id: number | null;
}

export interface CarritoEspera {
  id: number;
  etiqueta: string;
  actualizado_en: string;
  estado: EstadoCarrito;
}

export interface CarritoYEsperas {
  activo: EstadoCarrito;
  esperas: CarritoEspera[];
}

export interface EntradaPagoVenta {
  medio_pago_codigo: string;
  monto_centavos: number;
  cuotas: number;
  referencia: string;
}

export interface VentaItemDetalle {
  id: number;
  producto_id: number | null;
  sku: string;
  nombre: string;
  variante: string;
  unidad: string;
  cantidad_milli: number;
  devuelto_milli: number;
  precio_unit_centavos: number;
  costo_unit_centavos: number | null;
  alicuota_iva_bps: number;
  total_linea_centavos: number;
  nota: string;
}

export interface VentaResumen {
  id: number;
  fecha: string;
  turno_id: number | null;
  vendedor_nombre: string;
  cliente_nombre: string;
  medios_resumen: string;
  total_centavos: number;
  ganancia_centavos: number | null;
  devuelto_centavos: number;
  anulada: boolean;
}

export interface VentaDetalle {
  id: number;
  fecha: string;
  turno_id: number | null;
  vendedor_nombre: string;
  cliente_id: number | null;
  cliente_nombre: string;
  subtotal_centavos: number;
  descuento_bps: number;
  descuento_centavos: number;
  ajuste_pago_etiqueta: string;
  ajuste_pago_centavos: number;
  redondeo_centavos: number;
  iva_centavos: number;
  total_centavos: number;
  costo_total_centavos: number | null;
  abonado_centavos: number;
  vuelto_centavos: number;
  ya_devuelto_centavos: number;
  nota: string;
  anulada: boolean;
  anulada_en: string | null;
  advertencia_impresion?: string | null | undefined;
  items: VentaItemDetalle[];
  pagos: Array<{
    id: number;
    medio_pago_codigo: string;
    medio_pago_nombre: string;
    monto_centavos: number;
    cuotas: number;
    referencia: string;
  }>;
}

export interface DevolucionResumen {
  id: number;
  fecha: string;
  venta_id: number;
  turno_id: number | null;
  medio_pago_codigo: string;
  medio_pago_nombre: string;
  reembolso_centavos: number;
  costo_centavos: number | null;
  iva_centavos: number;
  repone_stock: boolean;
  total_milli: number;
  motivo: string;
}

export interface TotalPorMedio {
  medio_codigo: string;
  medio_nombre: string;
  impacta_caja_fisica: boolean;
  monto_centavos: number | null;
  cantidad_pagos?: number | null | undefined;
}

export interface MovimientoCaja {
  id: number;
  turno_id: number;
  fecha: string;
  tipo: string;
  concepto: string;
  monto_centavos: number | null;
  referencia_tipo: string;
  referencia_id: number | null;
  anulado: boolean;
}

export interface TurnoCaja {
  id: number;
  caja_id: number;
  usuario_nombre?: string | undefined;
  abierto_en: string;
  cerrado_en: string | null;
  fondo_inicial_centavos: number;
  esperado_centavos: number | null;
  contado_centavos: number;
  diferencia_centavos: number | null;
  arqueo_denominaciones_json: string;
  nota_apertura: string;
  nota_cierre: string;
  abierto: boolean;
  es_turno_dia_anterior?: boolean | undefined;
  totales: {
    cantidad_ventas: number;
    cantidad_anuladas: number;
    por_medio: TotalPorMedio[];
    ventas_efectivo_centavos: number | null;
    ingresos_centavos: number | null;
    cobros_fiado_centavos: number | null;
    egresos_centavos: number | null;
    devoluciones_efectivo_centavos?: number | null | undefined;
    esperado_visible_centavos: number | null;
  };
  movimientos: MovimientoCaja[];
}

export interface ClienteResumen {
  id: number;
  nombre: string;
  documento: string;
  condicion_iva: string;
  telefono: string;
  email: string;
  direccion: string;
  nota: string;
  saldo_centavos: number;
  limite_centavos: number;
  activo: boolean;
  anonimizado?: boolean;
}

export interface MovimientoCliente {
  id: number;
  fecha: string;
  tipo: string;
  referencia_id: number | null;
  monto_centavos: number;
  medio_pago_codigo: string;
  nota: string;
  saldo_corrido_centavos: number;
  anulado: boolean;
}

export interface LibroCliente {
  cliente: ClienteResumen;
  movimientos: MovimientoCliente[];
}

export interface VentaClienteResumen {
  id: number;
  fecha: string;
  total_centavos: number;
  anulada: boolean;
}

export interface ExportacionDatosCliente {
  cliente: ClienteResumen;
  movimientos: MovimientoCliente[];
  ventas_resumen: VentaClienteResumen[];
  exportado_en: string;
}

export interface PresupuestoResumen {
  id: number;
  fecha: string;
  valido_dias: number;
  dias_restantes: number | null;
  vencido: boolean;
  vendedor_nombre: string;
  cliente_nombre: string;
  total_centavos: number;
  estado: string;
  venta_id_convertida: number | null;
  nota: string;
}

export interface PresupuestoItemDetalle {
  producto_id: number | null;
  sku: string;
  nombre: string;
  variante: string;
  unidad: string;
  cantidad_milli: number;
  precio_unit_centavos: number;
  costo_unit_centavos: number | null;
  alicuota_iva_bps: number;
  total_linea_centavos: number;
}

export interface PresupuestoDetalle {
  resumen: PresupuestoResumen;
  cliente_id: number | null;
  cliente_documento: string;
  cliente_condicion_iva: string;
  cliente_direccion: string;
  subtotal_centavos: number;
  descuento_bps: number;
  descuento_centavos: number;
  items: PresupuestoItemDetalle[];
}

const MEDIOS_PREVIEW: MedioPago[] = [
  {
    id: 1,
    codigo: "efectivo",
    nombre: "Efectivo",
    tipo: "efectivo",
    ajuste_bps: -500,
    impacta_caja_fisica: true,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 1,
    activo: true,
  },
  {
    id: 2,
    codigo: "transferencia",
    nombre: "Transferencia",
    tipo: "banco",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 2,
    activo: true,
  },
  {
    id: 3,
    codigo: "qr",
    nombre: "QR / Mercado Pago",
    tipo: "billetera",
    ajuste_bps: 0,
    impacta_caja_fisica: false,
    requiere_cliente: false,
    permite_cuotas: false,
    cuotas_csv: "1",
    orden: 3,
    activo: true,
  },
];

const DENOMS_PREVIEW: DenominacionEfectivo[] = [
  { id: 1, valor_centavos: 2_000_000, etiqueta: "$20.000", orden: 1, activa: true },
  { id: 2, valor_centavos: 1_000_000, etiqueta: "$10.000", orden: 2, activa: true },
  { id: 3, valor_centavos: 200_000, etiqueta: "$2.000", orden: 3, activa: true },
  { id: 4, valor_centavos: 100_000, etiqueta: "$1.000", orden: 4, activa: true },
];

export async function listarMediosPago(soloActivos = true): Promise<MedioPago[]> {
  if (!enEntornoTauri()) return MEDIOS_PREVIEW;
  return invocarSeguro<MedioPago[]>("listar_medios_pago", {
    soloActivos,
    token: obtenerTokenSesion(),
  });
}

export async function listarDenominacionesEfectivo(): Promise<DenominacionEfectivo[]> {
  if (!enEntornoTauri()) return DENOMS_PREVIEW;
  return invocarSeguro<DenominacionEfectivo[]>("listar_denominaciones_efectivo", {
    token: obtenerTokenSesion(),
  });
}

export async function listarProductosPos(
  busqueda?: string,
  limite = 120,
  categoriaId?: number | null,
  ocultarSinStock?: boolean,
): Promise<ProductoPos[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ProductoPos[]>("listar_productos_pos", {
    token: obtenerTokenSesion(),
    busqueda: busqueda ?? null,
    limite,
    categoriaId: categoriaId ?? null,
    ocultarSinStock: ocultarSinStock ?? null,
  });
}

export async function obtenerCarritoYEsperas(
  claveSesion = CLAVE_SESION_CARRITO_FALLBACK,
): Promise<CarritoYEsperas> {
  if (!enEntornoTauri()) {
    return {
      activo: {
        lineas: [],
        descuento_bps: 0,
        cliente_id: null,
        nota: "",
        presupuesto_origen_id: null,
      },
      esperas: [],
    };
  }
  return invocarSeguro<CarritoYEsperas>("obtener_carrito_y_esperas", {
    token: obtenerTokenSesion(),
    claveSesion,
  });
}

export async function guardarCarritoActivo(
  estado: EstadoCarrito,
  claveSesion = CLAVE_SESION_CARRITO_FALLBACK,
): Promise<void> {
  if (!enEntornoTauri()) return;
  await invocarSeguro("guardar_carrito_activo", {
    token: obtenerTokenSesion(),
    claveSesion,
    estado,
  });
}

export async function aparcarCarrito(
  etiqueta: string,
  estado: EstadoCarrito,
  claveSesion = CLAVE_SESION_CARRITO_FALLBACK,
): Promise<CarritoYEsperas> {
  return invocarSeguro<CarritoYEsperas>("aparcar_carrito", {
    token: obtenerTokenSesion(),
    claveSesion,
    etiqueta,
    estado,
  });
}

export async function retomarCarrito(
  esperaId: number,
  claveSesion = CLAVE_SESION_CARRITO_FALLBACK,
): Promise<CarritoYEsperas> {
  return invocarSeguro<CarritoYEsperas>("retomar_carrito", {
    token: obtenerTokenSesion(),
    claveSesion,
    esperaId,
  });
}

export async function descartarCarritoEspera(
  esperaId: number,
  claveSesion = CLAVE_SESION_CARRITO_FALLBACK,
): Promise<CarritoYEsperas> {
  return invocarSeguro<CarritoYEsperas>("descartar_carrito_espera", {
    token: obtenerTokenSesion(),
    claveSesion,
    esperaId,
  });
}

export interface EntradaConfirmarVenta {
  items: Array<{
    producto_id: number | null;
    variante_id?: number | null;
    serie_id?: number | null;
    series?: string[] | undefined;
    sku: string;
    nombre: string;
    variante: string;
    unidad: string;
    cantidad_milli: number;
    precio_unit_centavos: number;
    costo_unit_centavos: number | null;
    alicuota_iva_bps: number;
    nota: string;
  }>;
  pagos: EntradaPagoVenta[];
  descuento_bps: number;
  cliente_id: number | null;
  lista_precio_id?: number | null;
  abonado_centavos: number;
  nota: string;
  presupuesto_origen_id: number | null;
  clave_sesion_carrito: string;
  token_autorizacion?: string | null;
  idempotency_key?: string | null;
}

const PREFIJO_IDEMPOTENCIA_VENTA = "mostrador_idempotencia_venta:";

interface RegistroIdempotenciaVenta {
  clave: string;
  hash: string;
}

function serializarPayloadVentaCanonico(entrada: EntradaConfirmarVenta): string {
  const items = entrada.items.map((it) => ({
    producto_id: it.producto_id ?? null,
    variante_id: it.variante_id ?? null,
    serie_id: it.serie_id ?? null,
    series: it.series ?? [],
    sku: it.sku,
    nombre: it.nombre,
    variante: it.variante,
    unidad: it.unidad,
    cantidad_milli: it.cantidad_milli,
    precio_unit_centavos: it.precio_unit_centavos,
    costo_unit_centavos: it.costo_unit_centavos ?? 0,
    alicuota_iva_bps: it.alicuota_iva_bps,
    nota: it.nota,
  }));
  const pagos = entrada.pagos.map((p) => ({
    medio_pago_codigo: p.medio_pago_codigo,
    monto_centavos: p.monto_centavos,
    cuotas: p.cuotas,
    referencia: p.referencia,
  }));
  return JSON.stringify({
    items,
    pagos,
    descuento_bps: entrada.descuento_bps,
    cliente_id: entrada.cliente_id ?? null,
    lista_precio_id: entrada.lista_precio_id ?? null,
    abonado_centavos: entrada.abonado_centavos,
    nota: entrada.nota,
    presupuesto_origen_id: entrada.presupuesto_origen_id ?? null,
  });
}

async function calcularHashPayloadVenta(entrada: EntradaConfirmarVenta): Promise<string> {
  const canonico = serializarPayloadVentaCanonico(entrada);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const bytes = new TextEncoder().encode(canonico);
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `canon:${canonico}`;
}

function leerRegistroIdempotencia(claveStorage: string): RegistroIdempotenciaVenta | null {
  if (typeof window === "undefined") return null;
  const crudo = window.sessionStorage.getItem(claveStorage);
  if (!crudo) return null;
  try {
    const parsed = JSON.parse(crudo) as Partial<RegistroIdempotenciaVenta>;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.clave === "string" &&
      parsed.clave.length > 0 &&
      typeof parsed.hash === "string" &&
      parsed.hash.length > 0
    ) {
      return { clave: parsed.clave, hash: parsed.hash };
    }
  } catch {
    // Formato legado sin hash: se descarta para evitar colisiones con ventas distintas.
  }
  return null;
}

/**
 * Limpia la clave de idempotencia de venta en `sessionStorage`.
 * Si se omite `claveSesion`, elimina todas las claves `mostrador_idempotencia_venta:*`.
 */
export function limpiarIdempotenciaVenta(claveSesion?: string): void {
  if (typeof window === "undefined") return;
  if (claveSesion !== undefined) {
    window.sessionStorage.removeItem(`${PREFIJO_IDEMPOTENCIA_VENTA}${claveSesion}`);
    return;
  }
  const porBorrar: string[] = [];
  for (let i = 0; i < window.sessionStorage.length; i += 1) {
    const k = window.sessionStorage.key(i);
    if (k && k.startsWith(PREFIJO_IDEMPOTENCIA_VENTA)) {
      porBorrar.push(k);
    }
  }
  for (const k of porBorrar) {
    window.sessionStorage.removeItem(k);
  }
}

export async function confirmarVenta(
  entrada: EntradaConfirmarVenta,
  idempotencyKey?: string,
): Promise<VentaDetalle> {
  const claveStorage = `${PREFIJO_IDEMPOTENCIA_VENTA}${entrada.clave_sesion_carrito}`;
  const claveExplicita = idempotencyKey?.trim() || entrada.idempotency_key?.trim() || null;
  let claveEfectiva = claveExplicita;
  if (!claveEfectiva) {
    const hash = await calcularHashPayloadVenta(entrada);
    const previo = leerRegistroIdempotencia(claveStorage);
    claveEfectiva = previo && previo.hash === hash ? previo.clave : crypto.randomUUID();
    if (typeof window !== "undefined") {
      const registro: RegistroIdempotenciaVenta = { clave: claveEfectiva, hash };
      window.sessionStorage.setItem(claveStorage, JSON.stringify(registro));
    }
  }
  // Rust `EntradaItemVenta.costo_unit_centavos` es `i64` (no `Option<i64>`); normalizar `null -> 0`.
  const entradaNormalizada = {
    ...entrada,
    items: entrada.items.map((it) => ({
      ...it,
      costo_unit_centavos: it.costo_unit_centavos ?? 0,
    })),
    idempotency_key: claveEfectiva,
  };
  const detalle = await invocarSeguro<VentaDetalle>("confirmar_venta", {
    token: obtenerTokenSesion(),
    entrada: entradaNormalizada,
  });
  if (!claveExplicita) {
    limpiarIdempotenciaVenta(entrada.clave_sesion_carrito);
  }
  return detalle;
}

export async function listarVentas(
  filtro: { estado?: string; q?: string } = {},
): Promise<VentaResumen[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<VentaResumen[]>("listar_ventas", {
    token: obtenerTokenSesion(),
    filtro,
  });
}

export async function obtenerVentaDetalle(ventaId: number): Promise<VentaDetalle> {
  return invocarSeguro<VentaDetalle>("obtener_venta_detalle", {
    token: obtenerTokenSesion(),
    ventaId,
  });
}

export async function anularVenta(ventaId: number, motivo: string): Promise<VentaDetalle> {
  return invocarSeguro<VentaDetalle>("anular_venta", {
    token: obtenerTokenSesion(),
    ventaId,
    motivo,
  });
}

export async function registrarDevolucion(entrada: {
  venta_id: number;
  items: Array<{ venta_item_id: number; cantidad_milli: number }>;
  medio_pago_codigo: string;
  repone_stock: boolean;
  motivo: string;
}): Promise<DevolucionResumen> {
  return invocarSeguro<DevolucionResumen>("registrar_devolucion", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function listarDevoluciones(limite = 50): Promise<DevolucionResumen[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<DevolucionResumen[]>("listar_devoluciones", {
    token: obtenerTokenSesion(),
    limite,
  });
}

export async function obtenerTurnoActivo(): Promise<TurnoCaja | null> {
  if (!enEntornoTauri()) return null;
  return invocarSeguro<TurnoCaja | null>("obtener_turno_activo", {
    token: obtenerTokenSesion(),
  });
}

export async function abrirTurno(fondoInicialCentavos: number, nota: string): Promise<TurnoCaja> {
  return invocarSeguro<TurnoCaja>("abrir_turno", {
    token: obtenerTokenSesion(),
    entrada: { fondo_inicial_centavos: fondoInicialCentavos, nota },
  });
}

export async function registrarMovimientoCaja(
  tipo: "ingreso" | "egreso" | "retiro",
  concepto: string,
  montoCentavos: number,
): Promise<TurnoCaja> {
  return invocarSeguro<TurnoCaja>("registrar_movimiento_caja", {
    token: obtenerTokenSesion(),
    entrada: { tipo, concepto, monto_centavos: montoCentavos },
  });
}

export async function anularMovimientoCaja(movimientoId: number): Promise<TurnoCaja> {
  return invocarSeguro<TurnoCaja>("anular_movimiento_caja", {
    token: obtenerTokenSesion(),
    movimientoId,
  });
}

export async function cerrarTurno(entrada: {
  contado_centavos: number | null;
  denominaciones: Array<{ valor_centavos: number; cantidad: number }>;
  nota_cierre: string;
}): Promise<TurnoCaja> {
  return invocarSeguro<TurnoCaja>("cerrar_turno", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function listarTurnos(): Promise<TurnoCaja[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<TurnoCaja[]>("listar_turnos", {
    token: obtenerTokenSesion(),
    limite: 20,
  });
}

export async function listarClientes(
  busqueda?: string,
  soloConDeuda = false,
): Promise<ClienteResumen[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ClienteResumen[]>("listar_clientes", {
    token: obtenerTokenSesion(),
    busqueda: busqueda ?? null,
    soloConDeuda,
  });
}

export async function guardarCliente(entrada: {
  id: number | null;
  nombre: string;
  documento: string;
  condicion_iva: string;
  telefono: string;
  email: string;
  direccion: string;
  nota: string;
  limite_centavos: number;
}): Promise<ClienteResumen> {
  return invocarSeguro<ClienteResumen>("guardar_cliente", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function obtenerLibroCliente(clienteId: number): Promise<LibroCliente> {
  return invocarSeguro<LibroCliente>("obtener_libro_cliente", {
    token: obtenerTokenSesion(),
    clienteId,
  });
}

export async function registrarPagoCliente(entrada: {
  cliente_id: number;
  monto_centavos: number;
  medio_pago_codigo: string;
  tipo: "cobro" | "sena";
  nota: string;
}): Promise<LibroCliente> {
  return invocarSeguro<LibroCliente>("registrar_pago_cliente", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function anularPagoCliente(movimientoId: number): Promise<LibroCliente> {
  return invocarSeguro<LibroCliente>("anular_pago_cliente", {
    token: obtenerTokenSesion(),
    movimientoId,
  });
}

export async function exportarDatosCliente(clienteId: number): Promise<ExportacionDatosCliente> {
  return invocarSeguro<ExportacionDatosCliente>("exportar_datos_cliente", {
    token: obtenerTokenSesion(),
    clienteId,
  });
}

export async function anonimizarCliente(
  clienteId: number,
  motivo: string,
): Promise<ClienteResumen> {
  return invocarSeguro<ClienteResumen>("anonimizar_cliente", {
    token: obtenerTokenSesion(),
    clienteId,
    motivo,
  });
}

export async function listarPresupuestos(
  estado?: string,
  limite?: number,
): Promise<PresupuestoResumen[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<PresupuestoResumen[]>("listar_presupuestos", {
    token: obtenerTokenSesion(),
    estado: estado ?? null,
    limite: limite ?? null,
  });
}

export async function obtenerPresupuesto(presupuestoId: number): Promise<PresupuestoDetalle> {
  return invocarSeguro<PresupuestoDetalle>("obtener_presupuesto", {
    token: obtenerTokenSesion(),
    presupuestoId,
  });
}

export async function guardarPresupuesto(entrada: {
  id: number | null;
  valido_dias: number;
  cliente_id: number | null;
  descuento_bps: number;
  nota: string;
  token_autorizacion?: string | null;
  items: Array<{
    producto_id: number | null;
    variante_id?: number | null;
    serie_id?: number | null;
    sku: string;
    nombre: string;
    variante: string;
    unidad: string;
    cantidad_milli: number;
    precio_unit_centavos: number;
    costo_unit_centavos: number | null;
    alicuota_iva_bps?: number;
    total_linea_centavos: number;
  }>;
}): Promise<PresupuestoDetalle> {
  return invocarSeguro<PresupuestoDetalle>("guardar_presupuesto", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function reabrirPresupuesto(presupuestoId: number): Promise<PresupuestoDetalle> {
  return invocarSeguro<PresupuestoDetalle>("reabrir_presupuesto", {
    token: obtenerTokenSesion(),
    presupuestoId,
  });
}

export async function eliminarPresupuesto(presupuestoId: number): Promise<void> {
  await invocarSeguro("eliminar_presupuesto", { token: obtenerTokenSesion(), presupuestoId });
}

export async function prepararConversionPresupuesto(
  presupuestoId: number,
  refrescarPrecios: boolean,
  forzarVencido: boolean,
): Promise<EstadoCarrito> {
  return invocarSeguro<EstadoCarrito>("preparar_conversion_presupuesto", {
    token: obtenerTokenSesion(),
    presupuestoId,
    refrescarPrecios,
    forzarVencido,
  });
}
