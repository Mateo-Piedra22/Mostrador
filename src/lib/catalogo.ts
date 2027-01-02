import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";
export {
  reproducirBeepEscaner,
  useEscanerHidGlobal,
  type OpcionesEscanerHid,
} from "./escanerHid";

export interface Categoria {
  id: number;
  nombre: string;
  color: string;
  orden: number;
  activa: boolean;
}

export interface UnidadMedida {
  id: number;
  codigo: string;
  nombre: string;
  permite_decimales: boolean;
  paso_milli: number;
  accesos_rapidos_json: string;
  activa: boolean;
}

export interface AlicuotaIva {
  id: number;
  codigo_arca: number;
  nombre: string;
  tasa_bps: number;
  predeterminada: boolean;
  activa: boolean;
}

export interface ListaPrecio {
  id: number;
  codigo: string;
  nombre: string;
  ajuste_bps: number;
  predeterminada: boolean;
  activa: boolean;
}

export interface CodigoBarras {
  id: number;
  codigo: string;
  es_principal: boolean;
  cantidad_bulto_milli: number;
}

export interface VarianteProducto {
  id: number;
  atributos_json: string;
  sku_variante: string;
  stock_milli: number;
  precio_extra_centavos: number;
  activa: boolean;
  imagen_hash?: string | undefined;
  imagen_alt?: string | undefined;
}

export interface LoteProducto {
  id: number;
  lote: string;
  vence_el: string;
  cantidad_milli: number;
}

export interface ComponenteCombo {
  componente_producto_id: number;
  cantidad_milli: number;
}

export interface ProductoCatalogo {
  id: number;
  sku: string;
  nombre: string;
  variante: string;
  marca: string;
  ubicacion: string;
  categoria_id: number | null;
  categoria_nombre: string;
  proveedor_id: number | null;
  proveedor_nombre: string;
  unidad_id: number | null;
  unidad_codigo: string;
  alicuota_iva_id: number | null;
  alicuota_iva_bps: number;
  costo_centavos: number | null;
  precio_centavos: number;
  stock_milli: number;
  stock_min_milli: number;
  stock_obj_milli: number;
  controla_stock: boolean;
  es_pesable: boolean;
  es_combo: boolean;
  favorito: boolean;
  activo: boolean;
  codigo_principal: string;
  imagen_hash?: string | undefined;
  imagen_alt?: string | undefined;
}

export interface PaginaProductosCatalogo {
  items: ProductoCatalogo[];
  total: number;
  offset: number;
  limite: number;
}

export interface ProductoDetalle {
  producto: ProductoCatalogo;
  codigos: CodigoBarras[];
  variantes: VarianteProducto[];
  lotes: LoteProducto[];
  combo_componentes: ComponenteCombo[];
}

export interface GuardarProductoEntrada {
  id: number | null;
  sku: string;
  nombre: string;
  variante: string;
  marca: string;
  ubicacion: string;
  categoria_id: number | null;
  proveedor_id: number | null;
  unidad_id: number | null;
  alicuota_iva_id: number | null;
  costo_centavos: number | null;
  precio_centavos: number;
  stock_milli: number;
  stock_min_milli: number;
  stock_obj_milli: number;
  controla_stock: boolean;
  es_pesable: boolean;
  es_combo: boolean;
  favorito: boolean;
  activo: boolean;
  codigos: CodigoBarras[];
  variantes: VarianteProducto[];
  lotes: LoteProducto[];
  combo_componentes: ComponenteCombo[];
}

export interface MovimientoStockItem {
  id: number;
  fecha: string;
  producto_id: number;
  sku: string;
  producto_nombre: string;
  tipo: string;
  delta_milli: number;
  stock_resultante_milli: number;
  motivo: string;
}

export interface FiltroAumentoMasivo {
  categoria_id: number | null;
  proveedor_id: number | null;
  campo: "precio" | "costo";
  porcentaje_bps: number;
  redondeo_multiplo_centavos: number;
  motivo: string;
}

export interface VistaPreviaAumento {
  producto_id: number;
  sku: string;
  nombre: string;
  valor_anterior_centavos: number;
  valor_nuevo_centavos: number;
}

export interface HistorialPrecioItem {
  id: number;
  fecha: string;
  sku: string;
  producto_nombre: string;
  campo: string;
  valor_anterior_centavos: number;
  valor_nuevo_centavos: number;
  origen: string;
  motivo: string;
  usuario_nombre: string;
}

export interface Promocion {
  id: number;
  nombre: string;
  tipo: string;
  reglas_json: string;
  desde: string;
  hasta: string;
  activa: boolean;
}

export interface ConfigBalanza {
  habilitada: boolean;
  prefijo_peso: string;
  prefijo_precio: string;
  largo_codigo: number;
  largo_valor: number;
  decimales_peso: number;
  decimales_precio: number;
}

export interface LecturaBalanza {
  modo: "peso" | "precio";
  codigo_plu: string;
  codigo_plu_raw: string;
  cantidad_milli: number | null;
  importe_centavos: number | null;
  digito_verificador_valido: boolean;
}

export interface Proveedor {
  id: number;
  nombre: string;
  cuit: string;
  telefono: string;
  email: string;
  direccion: string;
  nota: string;
  saldo_centavos: number;
  activo: boolean;
}

export interface CompraItemEntrada {
  producto_id: number | null;
  sku: string;
  nombre: string;
  cantidad_milli: number;
  costo_unit_centavos: number;
  lote?: string | undefined;
  vence_el?: string | undefined;
  nuevo_precio_venta_centavos?: number | undefined;
}

export interface RegistrarCompraEntrada {
  proveedor_id: number | null;
  proveedor_nombre: string;
  nro_comprobante: string;
  pagado_de_caja: boolean;
  actualizar_costo: boolean;
  actualizar_precio_venta?: boolean | undefined;
  nota: string;
  items: CompraItemEntrada[];
}

export interface AlertaSubaCosto {
  producto_id: number;
  sku: string;
  nombre: string;
  costo_anterior_centavos: number;
  costo_nuevo_centavos: number;
  suba_bps: number;
  suba_pct_texto: string;
}

export interface CompraResumen {
  id: number;
  fecha: string;
  proveedor_id: number | null;
  proveedor_nombre: string;
  nro_comprobante: string;
  total_centavos: number;
  pagado_de_caja: boolean;
  nota: string;
  alertas_suba_costo?: AlertaSubaCosto[] | undefined;
}

export interface ProveedorMovimiento {
  id: number;
  fecha: string;
  tipo: string;
  referencia_id: number | null;
  monto_centavos: number;
  nota: string;
}

export interface ResolucionCodigoPos {
  producto_id: number;
  sku: string;
  nombre: string;
  variante: string;
  unidad: string;
  precio_centavos: number;
  costo_centavos: number | null;
  alicuota_iva_bps: number;
  cantidad_milli: number;
  stock_milli?: number | undefined;
  controla_stock?: boolean | undefined;
  es_combo?: boolean | undefined;
  permitir_stock_negativo?: boolean | undefined;
  origen: string;
}

export async function listarCategorias(): Promise<Categoria[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<Categoria[]>("listar_categorias", { token: obtenerTokenSesion() });
}

export async function guardarCategoria(entrada: {
  id: number | null;
  nombre: string;
  color: string;
  orden: number;
  activa: boolean;
}): Promise<Categoria> {
  return invocarSeguro<Categoria>("guardar_categoria", {
    token: obtenerTokenSesion(),
    ...entrada,
  });
}

export async function listarUnidades(): Promise<UnidadMedida[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<UnidadMedida[]>("listar_unidades", { token: obtenerTokenSesion() });
}

export async function listarAlicuotasIva(): Promise<AlicuotaIva[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<AlicuotaIva[]>("listar_alicuotas_iva", { token: obtenerTokenSesion() });
}

export async function listarListasPrecios(): Promise<ListaPrecio[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ListaPrecio[]>("listar_listas_precios", { token: obtenerTokenSesion() });
}

export async function guardarListaPrecio(entrada: ListaPrecio): Promise<ListaPrecio> {
  return invocarSeguro<ListaPrecio>("guardar_lista_precio", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function listarProductosCatalogo(
  busqueda: string,
  categoriaId: number | null,
  soloActivos: boolean,
  soloBajoStock: boolean,
  limite = 100,
  offset = 0,
  filtrosExtra?: {
    estado?: "activos" | "inactivos" | "todos";
    soloSinStock?: boolean;
    tipo?: "todos" | "simple" | "combo" | "pesable";
  },
): Promise<PaginaProductosCatalogo> {
  if (!enEntornoTauri()) return { items: [], total: 0, offset, limite };
  return invocarSeguro<PaginaProductosCatalogo>("listar_productos_catalogo", {
    token: obtenerTokenSesion(),
    busqueda,
    categoriaId,
    soloActivos,
    soloBajoStock,
    limite,
    offset,
    estado: filtrosExtra?.estado ?? null,
    soloSinStock: filtrosExtra?.soloSinStock ?? null,
    tipo: filtrosExtra?.tipo && filtrosExtra.tipo !== "todos" ? filtrosExtra.tipo : null,
  });
}

export async function obtenerProductoDetalle(id: number): Promise<ProductoDetalle> {
  return invocarSeguro<ProductoDetalle>("obtener_producto_detalle", {
    token: obtenerTokenSesion(),
    id,
  });
}

export async function guardarProducto(
  entrada: GuardarProductoEntrada,
): Promise<ProductoDetalle> {
  return invocarSeguro<ProductoDetalle>("guardar_producto", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function ajustarStock(
  productoId: number,
  deltaMilli: number,
  motivo: string,
): Promise<number> {
  return invocarSeguro<number>("ajustar_stock", {
    token: obtenerTokenSesion(),
    productoId,
    deltaMilli,
    motivo,
  });
}

export async function listarKardex(
  productoId: number | null,
  limite = 100,
): Promise<MovimientoStockItem[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<MovimientoStockItem[]>("listar_kardex", {
    token: obtenerTokenSesion(),
    productoId,
    limite,
  });
}

export async function previsualizarAumentoMasivo(
  filtro: FiltroAumentoMasivo,
): Promise<VistaPreviaAumento[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<VistaPreviaAumento[]>("previsualizar_aumento_masivo", {
    token: obtenerTokenSesion(),
    filtro,
  });
}

export async function aplicarAumentoMasivo(filtro: FiltroAumentoMasivo): Promise<number> {
  return invocarSeguro<number>("aplicar_aumento_masivo", {
    token: obtenerTokenSesion(),
    filtro,
  });
}

export async function listarHistorialPrecios(
  productoId: number | null,
  limite = 100,
): Promise<HistorialPrecioItem[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<HistorialPrecioItem[]>("listar_historial_precios", {
    token: obtenerTokenSesion(),
    productoId,
    limite,
  });
}

export async function listarPromociones(): Promise<Promocion[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<Promocion[]>("listar_promociones", { token: obtenerTokenSesion() });
}

export async function guardarPromocion(entrada: Promocion): Promise<Promocion> {
  return invocarSeguro<Promocion>("guardar_promocion", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function obtenerConfigBalanza(): Promise<ConfigBalanza> {
  if (!enEntornoTauri()) {
    return {
      habilitada: true,
      prefijo_peso: "20",
      prefijo_precio: "21",
      largo_codigo: 5,
      largo_valor: 5,
      decimales_peso: 3,
      decimales_precio: 2,
    };
  }
  return invocarSeguro<ConfigBalanza>("obtener_config_balanza", { token: obtenerTokenSesion() });
}

export async function guardarConfigBalanza(cfg: ConfigBalanza): Promise<ConfigBalanza> {
  return invocarSeguro<ConfigBalanza>("guardar_config_balanza", {
    token: obtenerTokenSesion(),
    cfg,
  });
}

export async function parsearEtiquetaBalanza(codigo: string): Promise<LecturaBalanza | null> {
  if (!enEntornoTauri()) return null;
  return invocarSeguro<LecturaBalanza | null>("parsear_etiqueta_balanza", {
    token: obtenerTokenSesion(),
    codigo,
  });
}

export async function resolverCodigoBarrasPos(
  codigo: string,
): Promise<ResolucionCodigoPos | null> {
  if (!enEntornoTauri()) return null;
  return invocarSeguro<ResolucionCodigoPos | null>("resolver_codigo_barras_pos", {
    token: obtenerTokenSesion(),
    codigo,
  });
}

export async function listarProveedores(): Promise<Proveedor[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<Proveedor[]>("listar_proveedores", { token: obtenerTokenSesion() });
}

export async function guardarProveedor(entrada: Proveedor): Promise<Proveedor> {
  return invocarSeguro<Proveedor>("guardar_proveedor", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function registrarCompra(entrada: RegistrarCompraEntrada): Promise<CompraResumen> {
  return invocarSeguro<CompraResumen>("registrar_compra", {
    token: obtenerTokenSesion(),
    entrada,
  });
}

export async function listarCompras(limite = 100): Promise<CompraResumen[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<CompraResumen[]>("listar_compras", {
    token: obtenerTokenSesion(),
    limite,
  });
}

export async function registrarPagoProveedor(
  proveedorId: number,
  montoCentavos: number,
  nota: string,
  pagadoDeCaja: boolean,
): Promise<number> {
  return invocarSeguro<number>("registrar_pago_proveedor", {
    token: obtenerTokenSesion(),
    proveedorId,
    montoCentavos,
    nota,
    pagadoDeCaja,
  });
}

export async function listarMovimientosProveedor(
  proveedorId: number,
): Promise<ProveedorMovimiento[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<ProveedorMovimiento[]>("listar_movimientos_proveedor", {
    token: obtenerTokenSesion(),
    proveedorId,
  });
}

export interface SerieProducto {
  id: number;
  producto_id: number;
  variante_id: number | null;
  serie: string;
  estado: "disponible" | "vendida" | "garantia" | "baja" | string;
  venta_id: number | null;
  garantia_dias: number;
  nota: string;
  creado_en: string;
}

export interface ResultadoImagenProducto {
  hash: string;
  alt: string;
  thumb_bytes: number;
  full_bytes: number;
  deduplicada?: boolean | undefined;
}

export interface ErrorLineaCsv {
  linea: number;
  mensaje: string;
}

export interface MuestraFilaCsv {
  linea: number;
  sku: string;
  nombre: string;
  categoria: string;
  precio_centavos: number | null;
  costo_centavos: number | null;
  stock_milli: number;
  codigo_barras: string;
  estado: string;
}

export interface PreviewImportacionCsv {
  delimitador: string;
  total_filas: number;
  validas: number;
  duplicadas: number;
  errores: ErrorLineaCsv[];
  muestra: MuestraFilaCsv[];
}

export interface ResultadoImportacionCsv {
  creados: number;
  actualizados: number;
  omitidos: number;
  errores: ErrorLineaCsv[];
}

export interface UltimoCostoProducto {
  producto_id: number;
  costo_actual_centavos: number;
  ultimo_costo_compra_centavos: number | null;
  fecha_ultima_compra: string | null;
  precio_venta_centavos: number;
}

export async function guardarImagenProducto(
  productoId: number,
  bytesBase64: string,
  alt: string,
): Promise<ResultadoImagenProducto> {
  return invocarSeguro<ResultadoImagenProducto>("guardar_imagen_producto", {
    token: obtenerTokenSesion(),
    productoId,
    bytesBase64,
    alt: alt || null,
  });
}

export async function guardarImagenVariante(
  varianteId: number,
  bytesBase64: string,
  alt: string,
): Promise<ResultadoImagenProducto> {
  return invocarSeguro<ResultadoImagenProducto>("guardar_imagen_variante", {
    token: obtenerTokenSesion(),
    varianteId,
    bytesBase64,
    alt: alt || null,
  });
}

export async function eliminarImagenProducto(productoId: number): Promise<void> {
  await invocarSeguro<unknown>("eliminar_imagen_producto", {
    token: obtenerTokenSesion(),
    productoId,
  });
}

export async function eliminarImagenVariante(varianteId: number): Promise<void> {
  await invocarSeguro<unknown>("eliminar_imagen_variante", {
    token: obtenerTokenSesion(),
    varianteId,
  });
}

export async function obtenerImagenDataUrl(
  hash: string,
  variante: "thumb" | "full" = "thumb",
): Promise<string | null> {
  if (!hash || !enEntornoTauri()) return null;
  return invocarSeguro<string>("obtener_imagen_data_url", {
    token: obtenerTokenSesion(),
    hash,
    variante,
  });
}

export async function limpiarImagenesHuerfanas(): Promise<number> {
  if (!enEntornoTauri()) return 0;
  return invocarSeguro<number>("limpiar_imagenes_huerfanas", {
    token: obtenerTokenSesion(),
  });
}

export async function previsualizarProximoSku(params: {
  categoria_id?: number | null | undefined;
  nombre?: string | undefined;
  marca?: string | undefined;
  talle?: string | undefined;
  color?: string | undefined;
  codigo_barras?: string | undefined;
}): Promise<string> {
  if (!enEntornoTauri()) return "ART-0001";
  return invocarSeguro<string>("previsualizar_proximo_sku", {
    token: obtenerTokenSesion(),
    categoriaId: params.categoria_id ?? null,
    nombre: params.nombre ?? null,
    marca: params.marca ?? null,
    talle: params.talle ?? null,
    color: params.color ?? null,
    codigoBarras: params.codigo_barras ?? null,
  });
}

export async function generarSkusFaltantes(): Promise<number> {
  if (!enEntornoTauri()) return 0;
  return invocarSeguro<number>("generar_skus_faltantes", {
    token: obtenerTokenSesion(),
  });
}

export async function previsualizarImportacionCsv(
  contenidoCsv: string,
): Promise<PreviewImportacionCsv> {
  return invocarSeguro<PreviewImportacionCsv>("previsualizar_importacion_csv", {
    token: obtenerTokenSesion(),
    contenidoCsv,
  });
}

export async function importarProductosCsv(
  contenidoCsv: string,
  actualizarExistentes: boolean,
): Promise<ResultadoImportacionCsv> {
  return invocarSeguro<ResultadoImportacionCsv>("importar_productos_csv", {
    token: obtenerTokenSesion(),
    contenidoCsv,
    actualizarExistentes,
  });
}

export async function listarSeriesProducto(productoId: number): Promise<SerieProducto[]> {
  if (!enEntornoTauri()) return [];
  return invocarSeguro<SerieProducto[]>("listar_series_producto", {
    token: obtenerTokenSesion(),
    productoId,
  });
}

export async function guardarSerieProducto(entrada: {
  id?: number | null | undefined;
  producto_id: number;
  variante_id?: number | null | undefined;
  serie: string;
  estado?: string | undefined;
  venta_id?: number | null | undefined;
  garantia_dias: number;
  nota?: string | undefined;
}): Promise<SerieProducto> {
  return invocarSeguro<SerieProducto>("guardar_serie_producto", {
    token: obtenerTokenSesion(),
    entrada: {
      id: entrada.id ?? null,
      producto_id: entrada.producto_id,
      variante_id: entrada.variante_id ?? null,
      serie: entrada.serie,
      estado: entrada.estado ?? null,
      venta_id: entrada.venta_id ?? null,
      garantia_dias: entrada.garantia_dias,
      nota: entrada.nota ?? null,
    },
  });
}

export async function obtenerUltimoCostoProducto(
  productoId: number,
): Promise<UltimoCostoProducto | null> {
  if (!enEntornoTauri()) return null;
  return invocarSeguro<UltimoCostoProducto>("obtener_ultimo_costo_producto", {
    token: obtenerTokenSesion(),
    productoId,
  });
}
