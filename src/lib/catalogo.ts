import { useEffect, useRef } from "react";
import { enEntornoTauri, invocarSeguro, obtenerTokenSesion } from "./ipc";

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
}

export interface RegistrarCompraEntrada {
  proveedor_id: number | null;
  proveedor_nombre: string;
  nro_comprobante: string;
  pagado_de_caja: boolean;
  actualizar_costo: boolean;
  nota: string;
  items: CompraItemEntrada[];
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

/**
 * Interceptor global de lector de código de barras USB HID (keyboard wedge).
 * Distingue ráfagas rápidas (< 45 ms entre teclas terminadas en Enter o Tab),
 * ignora escritura normal en inputs/textareas/selects y evita el doble submit del form.
 */
export function useEscanerHidGlobal(onCodigo: (codigo: string) => void, activo = true) {
  const bufferRef = useRef("");
  const ultimoTsRef = useRef(0);
  const callbackRef = useRef(onCodigo);
  callbackRef.current = onCodigo;

  useEffect(() => {
    if (!activo) return;

    function esCampoEditable(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return target.dataset.scannerOk !== "true";
      }
      return target.isContentEditable;
    }

    function manejarTecla(ev: KeyboardEvent) {
      if (esCampoEditable(ev.target)) {
        bufferRef.current = "";
        return;
      }

      const ahora = performance.now();
      const gap = ahora - ultimoTsRef.current;
      ultimoTsRef.current = ahora;

      if (ev.key === "Enter" || ev.key === "Tab") {
        if (bufferRef.current.length >= 4 && gap < 60) {
          ev.preventDefault();
          const codigo = bufferRef.current;
          bufferRef.current = "";
          callbackRef.current(codigo);
        } else {
          bufferRef.current = "";
        }
        return;
      }

      if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        if (gap > 50) {
          bufferRef.current = ev.key;
        } else {
          bufferRef.current += ev.key;
        }
      }
    }

    window.addEventListener("keydown", manejarTecla);
    return () => window.removeEventListener("keydown", manejarTecla);
  }, [activo]);
}
