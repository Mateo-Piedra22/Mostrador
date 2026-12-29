//! Tipos de catalogo, variantes, lotes, combos y paginacion.

use super::*;

/// Código de barras adicional (o de bulto) vinculado a un producto.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodigoBarras {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Código EAN/UPC/interno.
    pub codigo: String,
    /// Marca el código principal del producto.
    pub es_principal: bool,
    /// Unidades/kg equivalentes al escanear este bulto (`1000 = 1`).
    pub cantidad_bulto_milli: i64,
}

/// Variante de producto (talle/color/etc.).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VarianteProducto {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Atributos en JSON (ej. `{"talle":"M","color":"Azul"}`).
    pub atributos_json: String,
    /// SKU propio de la variante.
    pub sku_variante: String,
    /// Stock de la variante en milésimas.
    pub stock_milli: i64,
    /// Recargo/descuento sobre el precio base en centavos.
    pub precio_extra_centavos: i64,
    /// Activa.
    pub activa: bool,
    /// Hash SHA-256 de imagen WebP asociada a la variante.
    #[serde(default)]
    pub imagen_hash: String,
    /// Texto alternativo de accesibilidad.
    #[serde(default)]
    pub imagen_alt: String,
}

/// Lote con fecha de vencimiento (dietética/farmacia/alimentos).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoteProducto {
    /// Identificador (0 al crear).
    pub id: i64,
    /// Número o código de lote.
    pub lote: String,
    /// Fecha de vencimiento `YYYY-MM-DD`.
    pub vence_el: String,
    /// Cantidad disponible en milésimas.
    pub cantidad_milli: i64,
}

/// Componente de un combo o kit.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponenteCombo {
    /// ID del producto componente.
    pub componente_producto_id: i64,
    /// Cantidad consumida por unidad de combo en milésimas.
    pub cantidad_milli: i64,
}

/// Resumen de producto para listado y búsqueda en catálogo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoCatalogo {
    /// Identificador.
    pub id: i64,
    /// SKU interno.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Variante o presentación corta.
    pub variante: String,
    /// Marca.
    pub marca: String,
    /// Ubicación en depósito/góndola.
    pub ubicacion: String,
    /// Categoría.
    pub categoria_id: Option<i64>,
    /// Nombre de categoría.
    pub categoria_nombre: String,
    /// Proveedor principal.
    pub proveedor_id: Option<i64>,
    /// Nombre de proveedor.
    pub proveedor_nombre: String,
    /// Unidad de medida.
    pub unidad_id: Option<i64>,
    /// Código corto de unidad.
    pub unidad_codigo: String,
    /// Alícuota de IVA.
    pub alicuota_iva_id: Option<i64>,
    /// Tasa IVA en basis points.
    pub alicuota_iva_bps: i64,
    /// Costo en centavos (`None` si el actor no tiene `catalog.see_cost`).
    pub costo_centavos: Option<i64>,
    /// Precio base de venta en centavos.
    pub precio_centavos: i64,
    /// Stock en milésimas.
    pub stock_milli: i64,
    /// Stock mínimo en milésimas.
    pub stock_min_milli: i64,
    /// Stock objetivo en milésimas.
    pub stock_obj_milli: i64,
    /// Controla stock.
    pub controla_stock: bool,
    /// Es pesable / balanza.
    pub es_pesable: bool,
    /// Es combo/kit.
    pub es_combo: bool,
    /// Destacado en POS.
    pub favorito: bool,
    /// Activo.
    pub activo: bool,
    /// Código de barras principal.
    pub codigo_principal: String,
    /// Hash SHA-256 de imagen WebP asociada (vacío si no tiene).
    #[serde(default)]
    pub imagen_hash: String,
    /// Texto alternativo de accesibilidad.
    #[serde(default)]
    pub imagen_alt: String,
}

/// Entrada para crear o actualizar un producto junto con sus satélites.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardarProductoEntrada {
    /// Identificador (`None` para alta).
    pub id: Option<i64>,
    /// SKU único.
    pub sku: String,
    /// Nombre visible.
    pub nombre: String,
    /// Variante corta.
    pub variante: String,
    /// Marca.
    pub marca: String,
    /// Ubicación.
    pub ubicacion: String,
    /// Categoría.
    pub categoria_id: Option<i64>,
    /// Proveedor.
    pub proveedor_id: Option<i64>,
    /// Unidad de medida.
    pub unidad_id: Option<i64>,
    /// Alícuota IVA.
    pub alicuota_iva_id: Option<i64>,
    /// Costo unitario en centavos (`None` conserva el valor previo al editar sin `catalog.see_cost`).
    #[serde(default)]
    pub costo_centavos: Option<i64>,
    /// Precio de venta en centavos.
    pub precio_centavos: i64,
    /// Stock inicial (solo en alta; en edición se ajusta vía kardex o compra).
    pub stock_milli: i64,
    /// Stock mínimo.
    pub stock_min_milli: i64,
    /// Stock objetivo.
    pub stock_obj_milli: i64,
    /// Controla stock.
    pub controla_stock: bool,
    /// Es pesable.
    pub es_pesable: bool,
    /// Es combo.
    pub es_combo: bool,
    /// Favorito.
    pub favorito: bool,
    /// Activo.
    pub activo: bool,
    /// Códigos de barras asociados.
    pub codigos: Vec<CodigoBarras>,
    /// Variantes asociadas.
    pub variantes: Vec<VarianteProducto>,
    /// Lotes y vencimientos asociados.
    pub lotes: Vec<LoteProducto>,
    /// Componentes cuando `es_combo == true`.
    pub combo_componentes: Vec<ComponenteCombo>,
}

/// Detalle completo de un producto para edición.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductoDetalle {
    /// Datos base.
    pub producto: ProductoCatalogo,
    /// Códigos de barras.
    pub codigos: Vec<CodigoBarras>,
    /// Variantes.
    pub variantes: Vec<VarianteProducto>,
    /// Lotes y vencimientos.
    pub lotes: Vec<LoteProducto>,
    /// Componentes si es combo.
    pub combo_componentes: Vec<ComponenteCombo>,
}

/// Movimiento de kardex de stock.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovimientoStockItem {
    /// Identificador.
    pub id: i64,
    /// Fecha ISO.
    pub fecha: String,
    /// Producto ID.
    pub producto_id: i64,
    /// SKU.
    pub sku: String,
    /// Nombre del producto.
    pub producto_nombre: String,
    /// Tipo de movimiento (`venta`, `compra`, `devolucion`, `ajuste`, `alta`).
    pub tipo: String,
    /// Variación en milésimas.
    pub delta_milli: i64,
    /// Stock resultante en milésimas.
    pub stock_resultante_milli: i64,
    /// Motivo o referencia.
    pub motivo: String,
}

/// Página de resultados del catálogo con conteo total real (`BE-22`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaginaProductosCatalogo {
    /// Productos de la página solicitada.
    pub items: Vec<ProductoCatalogo>,
    /// Cantidad total que coincide con los filtros.
    pub total: i64,
    /// Desplazamiento aplicado.
    pub offset: i64,
    /// Límite aplicado.
    pub limite: i64,
}
