//! Comandos IPC de Tauri para catálogo dinámico, precios, promociones, balanzas y compras (Fase 3).

use tauri::State;

use crate::catalogo::auxiliares::{self, AlicuotaIva, Categoria, ListaPrecio, UnidadMedida};
use crate::catalogo::balanza::{self, ConfigBalanza, LecturaBalanza};
use crate::catalogo::compras::{
    self, CompraResumen, Proveedor, ProveedorMovimiento, RegistrarCompraEntrada,
    UltimoCostoProducto,
};
use crate::catalogo::imagenes::{self, ImagenGuardada};
use crate::catalogo::importacion_csv::{self, ResumenImportacionCsv, VistaPreviaImportacionCsv};
use crate::catalogo::precios::{
    self, FiltroAumentoMasivo, HistorialPrecioItem, Promocion, VistaPreviaAumento,
};
use crate::catalogo::productos::{
    self, GuardarProductoEntrada, MovimientoStockItem, PaginaProductosCatalogo, ProductoDetalle,
    ResolucionCodigoPos,
};
use crate::catalogo::series::{self, EntradaSerieProducto, SerieProducto};
use crate::catalogo::sku::{self, ContextoSku};
use crate::db::BaseDatos;
use crate::error::ErrorMostrador;
use crate::seguridad::exigir_permiso;

/// Lista categorías de productos (habilitado para `catalog.view` y `pos.sell`).
#[tauri::command]
pub fn listar_categorias(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<Categoria>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("catalog.view")
            && !actor.tiene_permiso("pos.sell")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar categorías.".to_string(),
            ));
        }
        auxiliares::listar_categorias(conn)
    })
}

/// Crea o actualiza una categoría.
#[tauri::command]
pub fn guardar_categoria(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    id: Option<i64>,
    nombre: String,
    color: String,
    orden: i64,
    activa: bool,
) -> Result<Categoria, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| auxiliares::guardar_categoria(conn, id, &nombre, &color, orden, activa))
}

/// Lista unidades de medida.
#[tauri::command]
pub fn listar_unidades(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<UnidadMedida>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| auxiliares::listar_unidades(conn))
}

/// Lista alícuotas de IVA oficiales ARCA.
#[tauri::command]
pub fn listar_alicuotas_iva(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<AlicuotaIva>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| auxiliares::listar_alicuotas_iva(conn))
}

/// Lista listas de precios.
#[tauri::command]
pub fn listar_listas_precios(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<ListaPrecio>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| auxiliares::listar_listas_precios(conn))
}

/// Crea o actualiza una lista de precios.
#[tauri::command]
pub fn guardar_lista_precio(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: ListaPrecio,
) -> Result<ListaPrecio, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| auxiliares::guardar_lista_precio(conn, &entrada))
}

/// Lista productos del catálogo usando FTS5 sanitizado y paginación (`BE-22`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn listar_productos_catalogo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    busqueda: String,
    categoria_id: Option<i64>,
    solo_activos: bool,
    solo_bajo_stock: bool,
    limite: Option<i64>,
    offset: Option<i64>,
    estado: Option<String>,
    solo_sin_stock: Option<bool>,
    tipo: Option<String>,
) -> Result<PaginaProductosCatalogo, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    let extra = productos::FiltrosCatalogoExtra {
        estado,
        solo_sin_stock,
        tipo,
    };
    bd.con_conexion(|conn| {
        productos::listar_productos_con_filtros(
            conn,
            &actor,
            &busqueda,
            categoria_id,
            solo_activos,
            solo_bajo_stock,
            limite,
            offset,
            &extra,
        )
    })
}

/// Obtiene el detalle completo de un producto.
#[tauri::command]
pub fn obtener_producto_detalle(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    id: i64,
) -> Result<ProductoDetalle, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| productos::obtener_producto_detalle(conn, &actor, id))
}

/// Crea o actualiza un producto con sus códigos, variantes, lotes y combos.
#[tauri::command]
pub fn guardar_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: GuardarProductoEntrada,
) -> Result<ProductoDetalle, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| productos::guardar_producto(conn, &actor, &entrada))
}

/// Ajusta manualmente el stock dejando registro en kardex.
#[tauri::command]
pub fn ajustar_stock(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: i64,
    delta_milli: i64,
    motivo: String,
) -> Result<i64, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| {
        productos::ajustar_stock(conn, &actor, producto_id, delta_milli, &motivo)
    })
}

/// Lista los movimientos de kardex de un producto o globales.
#[tauri::command]
pub fn listar_kardex(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: Option<i64>,
    limite: i64,
) -> Result<Vec<MovimientoStockItem>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| productos::listar_kardex(conn, producto_id, limite))
}

/// Previsualiza un aumento masivo de precios o costos.
#[tauri::command]
pub fn previsualizar_aumento_masivo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    filtro: FiltroAumentoMasivo,
) -> Result<Vec<VistaPreviaAumento>, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| precios::previsualizar_aumento_masivo(conn, &actor, &filtro))
}

/// Aplica un aumento masivo de precios o costos con registro en historial.
#[tauri::command]
pub fn aplicar_aumento_masivo(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    filtro: FiltroAumentoMasivo,
) -> Result<usize, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| precios::aplicar_aumento_masivo(conn, &actor, &filtro))
}

/// Lista el historial de cambios de precios y costos (oculta costos sin `catalog.see_cost`).
#[tauri::command]
pub fn listar_historial_precios(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: Option<i64>,
    limite: i64,
) -> Result<Vec<HistorialPrecioItem>, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| precios::listar_historial_precios(conn, &actor, producto_id, limite))
}

/// Lista las promociones comerciales configuradas.
#[tauri::command]
pub fn listar_promociones(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<Promocion>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| precios::listar_promociones(conn))
}

/// Crea o actualiza una promoción comercial.
#[tauri::command]
pub fn guardar_promocion(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: Promocion,
) -> Result<Promocion, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| precios::guardar_promocion(conn, &actor, &entrada))
}

/// Obtiene la configuración de balanzas EAN-13.
#[tauri::command]
pub fn obtener_config_balanza(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<ConfigBalanza, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| balanza::obtener_config_balanza(conn))
}

/// Guarda la configuración de balanzas EAN-13.
#[tauri::command]
pub fn guardar_config_balanza(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    cfg: ConfigBalanza,
) -> Result<ConfigBalanza, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    bd.con_conexion(|conn| balanza::guardar_config_balanza(conn, &cfg))
}

/// Interpreta una etiqueta EAN-13 de balanza según la configuración activa.
#[tauri::command]
pub fn parsear_etiqueta_balanza(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    codigo: String,
) -> Result<Option<LecturaBalanza>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    let cfg = bd.con_conexion(|conn| balanza::obtener_config_balanza(conn))?;
    Ok(balanza::parsear_ean13_balanza(&codigo, &cfg))
}

/// Resuelve un código escaneado en el POS (balanza EAN-13, código de barras/bulto o SKU).
#[tauri::command]
pub fn resolver_codigo_barras_pos(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    codigo: String,
) -> Result<Option<ResolucionCodigoPos>, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "pos.sell"))?;
    bd.con_conexion(|conn| productos::resolver_codigo_barras_pos(conn, &actor, &codigo))
}

/// Lista proveedores (requiere `suppliers.manage` o `purchases.manage`, `BE-06`).
#[tauri::command]
pub fn listar_proveedores(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<Vec<Proveedor>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("suppliers.manage")
            && !actor.tiene_permiso("purchases.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar proveedores.".to_string(),
            ));
        }
        compras::listar_proveedores(conn)
    })
}

/// Crea o actualiza un proveedor.
#[tauri::command]
pub fn guardar_proveedor(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: Proveedor,
) -> Result<Proveedor, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "suppliers.manage"))?;
    bd.con_conexion(|conn| compras::guardar_proveedor(conn, &actor, &entrada))
}

/// Registra una compra multi-ítem a proveedor.
#[tauri::command]
pub fn registrar_compra(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: RegistrarCompraEntrada,
) -> Result<CompraResumen, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "purchases.manage"))?;
    bd.con_conexion(|conn| compras::registrar_compra(conn, &actor, &entrada))
}

/// Lista las compras recientes (requiere `purchases.manage` o `reports.view`, `BE-06`).
#[tauri::command]
pub fn listar_compras(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    limite: i64,
) -> Result<Vec<CompraResumen>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("purchases.manage")
            && !actor.tiene_permiso("reports.view")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar compras.".to_string(),
            ));
        }
        compras::listar_compras(conn, limite)
    })
}

/// Registra un pago a proveedor.
#[tauri::command]
pub fn registrar_pago_proveedor(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    proveedor_id: i64,
    monto_centavos: i64,
    nota: String,
    pagado_de_caja: bool,
) -> Result<i64, ErrorMostrador> {
    let actor =
        bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "purchases.manage"))?;
    bd.con_conexion(|conn| {
        compras::registrar_pago_proveedor(
            conn,
            &actor,
            proveedor_id,
            monto_centavos,
            &nota,
            pagado_de_caja,
        )
    })
}

/// Lista movimientos de cuenta corriente de un proveedor (requiere `suppliers.manage` o `purchases.manage`, `BE-06`).
#[tauri::command]
pub fn listar_movimientos_proveedor(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    proveedor_id: i64,
) -> Result<Vec<ProveedorMovimiento>, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("suppliers.manage")
            && !actor.tiene_permiso("purchases.manage")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar cuentas de proveedores.".to_string(),
            ));
        }
        compras::listar_movimientos_proveedor(conn, proveedor_id)
    })
}

/// Obtiene el costo actual y el último costo de compra de un producto.
#[tauri::command]
pub fn obtener_ultimo_costo_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: i64,
) -> Result<UltimoCostoProducto, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("purchases.manage")
            && !actor.tiene_permiso("catalog.see_cost")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar costos de productos.".to_string(),
            ));
        }
        compras::obtener_ultimo_costo_producto(conn, producto_id)
    })
}

/// Guarda y optimiza una imagen de producto a WebP (`thumb` 160px y `full` 800px, sin EXIF)
/// fuera de `Mutex<Connection>` y del hilo principal.
#[tauri::command]
pub async fn guardar_imagen_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: i64,
    bytes_base64: String,
    alt: Option<String>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        imagenes::guardar_imagen_producto_sin_lock(
            &bd_clon,
            &actor,
            &dir,
            producto_id,
            &bytes_base64,
            alt.as_deref(),
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error guardando imagen de producto: {e}")))?
}

/// Guarda y optimiza una imagen de variante a WebP (`thumb` 160px y `full` 800px, sin EXIF)
/// fuera de `Mutex<Connection>` y del hilo principal.
#[tauri::command]
pub async fn guardar_imagen_variante(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    variante_id: i64,
    bytes_base64: String,
    alt: Option<String>,
) -> Result<ImagenGuardada, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    let bd_clon = bd.inner().clone();
    let dir = bd.dir_datos().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        imagenes::guardar_imagen_variante_sin_lock(
            &bd_clon,
            &actor,
            &dir,
            variante_id,
            &bytes_base64,
            alt.as_deref(),
        )
    })
    .await
    .map_err(|e| ErrorMostrador::Io(format!("Error guardando imagen de variante: {e}")))?
}

/// Quita la referencia de imagen de un producto.
#[tauri::command]
pub fn eliminar_imagen_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: i64,
) -> Result<(), ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| imagenes::eliminar_imagen_producto(conn, producto_id))
}

/// Quita la referencia de imagen de una variante.
#[tauri::command]
pub fn eliminar_imagen_variante(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    variante_id: i64,
) -> Result<(), ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| imagenes::eliminar_imagen_variante(conn, variante_id))
}

/// Devuelve una imagen WebP almacenada como `data:image/webp;base64,...` (sin ampliar CSP).
#[tauri::command]
pub fn obtener_imagen_data_url(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    hash: String,
    variante: String,
) -> Result<String, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let _actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        Ok(())
    })?;
    imagenes::obtener_imagen_data_url(bd.dir_datos(), &hash, &variante)
}

/// Elimina archivos WebP huérfanos no referenciados por ningún producto ni variante.
#[tauri::command]
pub fn limpiar_imagenes_huerfanas(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<usize, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "config.manage"))?;
    let dir = bd.dir_datos().to_path_buf();
    bd.con_conexion(|conn| imagenes::limpiar_imagenes_huerfanas(conn, &dir))
}

/// Previsualiza el próximo SKU según el modo configurado en `perfil_comercio`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn previsualizar_proximo_sku(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    categoria_id: Option<i64>,
    nombre: Option<String>,
    marca: Option<String>,
    talle: Option<String>,
    color: Option<String>,
    codigo_barras: Option<String>,
) -> Result<String, ErrorMostrador> {
    bd.con_conexion(|conn| {
        let actor = crate::seguridad::resolver_sesion(conn, token.as_deref())?;
        if actor.seguridad_activa
            && !actor.tiene_permiso("catalog.view")
            && !actor.tiene_permiso("catalog.edit")
        {
            return Err(ErrorMostrador::PermisoDenegado(
                "No tenés permiso para consultar SKUs.".to_string(),
            ));
        }
        sku::previsualizar_proximo_sku(
            conn,
            &ContextoSku {
                categoria_id,
                nombre,
                marca,
                talle,
                color,
                codigo_barras,
            },
        )
    })
}

/// Asigna SKU automático a todos los productos sin SKU o con prefijo temporal `TMP-*`.
#[tauri::command]
pub fn generar_skus_faltantes(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
) -> Result<usize, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(sku::generar_skus_faltantes)
}

/// Previsualiza una importación masiva CSV antes de persistir cambios.
#[tauri::command]
pub fn previsualizar_importacion_csv(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    contenido_csv: String,
) -> Result<VistaPreviaImportacionCsv, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| importacion_csv::previsualizar_importacion_csv(conn, &contenido_csv))
}

/// Importa productos desde CSV de forma transaccional.
#[tauri::command]
pub fn importar_productos_csv(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    contenido_csv: String,
    actualizar_existentes: bool,
) -> Result<ResumenImportacionCsv, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| {
        importacion_csv::importar_productos_csv(conn, &actor, &contenido_csv, actualizar_existentes)
    })
}

/// Lista los números de serie/garantía asociados a un producto.
#[tauri::command]
pub fn listar_series_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    producto_id: i64,
) -> Result<Vec<SerieProducto>, ErrorMostrador> {
    let _actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.view"))?;
    bd.con_conexion(|conn| series::listar_series_producto(conn, producto_id))
}

/// Crea o actualiza un número de serie/garantía de producto.
#[tauri::command]
pub fn guardar_serie_producto(
    bd: State<'_, BaseDatos>,
    token: Option<String>,
    entrada: EntradaSerieProducto,
) -> Result<SerieProducto, ErrorMostrador> {
    let actor = bd.con_conexion(|conn| exigir_permiso(conn, token.as_deref(), "catalog.edit"))?;
    bd.con_conexion(|conn| series::guardar_serie_producto(conn, &actor, &entrada))
}
