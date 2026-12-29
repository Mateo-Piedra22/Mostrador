# Comandos IPC (Tauri v2)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

- **Comandos declarados**: 149
- **Comandos registrados en `src-tauri/src/lib.rs`**: 149

| Comando | Tipo | Registrado | Permiso / Auth | Origen | Descripción |
| --- | --- | :---: | --- | --- | --- |
| `obtener_config_arca` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Obtiene la configuración ARCA (nunca retorna la clave privada). |
| `guardar_config_arca` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Guarda la configuración ARCA validando CUIT (Módulo 11) y compatibilidad con sandbox MP (`N-P1-25`). |
| `cargar_credencial_arca` | Async | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Carga y valida el certificado X.509 PEM (extrayendo `subject`/vencimiento real) o la clave privada PEM (cifrada con DPAPI en `secretos/`) fuera del hilo principal. |
| `listar_cola_arca` | Sync | Sí | `sales.view` | `src-tauri/src/comandos/arca.rs` | Lista los comprobantes recientes en la cola outbox offline `cola_arca`. |
| `procesar_cola_arca` | Async | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Procesa los comprobantes pendientes en `cola_arca` usando WSAA + WSFEv1 real (HTTPS/SOAP) sin mantener el `Mutex<Connection>` durante llamadas de red (`BED-004`). |
| `reintentar_item_arca` | Async | Sí | `config.manage` o `pos.sell` | `src-tauri/src/comandos/arca.rs` | Fuerza el reintento inmediato de un comprobante puntual en `cola_arca` (`config.manage` o `pos.sell`) sin mantener el `Mutex<Connection>` durante llamadas de red (`BED-004`). |
| `obtener_config_cobro_digital` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/arca.rs` | Obtiene la configuración de cobros digitales (sin exponer tokens secretos). |
| `guardar_config_cobro_digital` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Guarda la configuración de cobros digitales validando CUIT y CBU/CVU doble DV BCRA. |
| `generar_qr_cobro` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/arca.rs` | Genera un QR interoperable Transferencias 3.0 EMVCo junto con su geometría SVG local. |
| `guardar_token_mercadopago` | Async | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Guarda el Access Token de Mercado Pago cifrado con DPAPI fuera del hilo principal (`config.manage`). |
| `eliminar_token_mercadopago` | Async | Sí | `config.manage` | `src-tauri/src/comandos/arca.rs` | Elimina el Access Token cifrado de Mercado Pago fuera del hilo principal (`config.manage`). |
| `crear_orden_mercadopago_qr` | Async | Sí | `pos.sell` | `src-tauri/src/comandos/arca.rs` | Crea una orden QR dinámica real en Mercado Pago Orders (`pos.sell`) sin bloquear SQLite (`BED-004`). |
| `crear_intencion_mercadopago_point` | Async | Sí | `pos.sell` | `src-tauri/src/comandos/arca.rs` | Crea una intención de cobro real en terminal Mercado Pago Point (`pos.sell`) sin bloquear SQLite (`BED-004`). |
| `consultar_estado_cobro_digital` | Async | Sí | `pos.sell` o `sales.view` | `src-tauri/src/comandos/arca.rs` | Consulta el estado real de un cobro digital (`pos.sell` o `sales.view`) sin bloquear SQLite (`BED-004`). |
| `cancelar_cobro_digital` | Async | Sí | `pos.sell` o `sales.void` | `src-tauri/src/comandos/arca.rs` | Cancela un cobro digital (`pos.sell` o `sales.void`) sin bloquear SQLite (`BED-004`). |
| `listar_cobros_digitales` | Sync | Sí | `sales.view` o `pos.sell` | `src-tauri/src/comandos/arca.rs` | Lista los últimos cobros digitales (`sales.view` o `pos.sell`). |
| `listar_categorias` | Sync | Sí | `catalog.view` o `pos.sell` | `src-tauri/src/comandos/catalogo.rs` | Lista categorías de productos (habilitado para `catalog.view` y `pos.sell`). |
| `guardar_categoria` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una categoría. |
| `listar_unidades` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista unidades de medida. |
| `listar_alicuotas_iva` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista alícuotas de IVA oficiales ARCA. |
| `listar_listas_precios` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista listas de precios. |
| `guardar_lista_precio` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una lista de precios. |
| `listar_productos_catalogo` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista productos del catálogo usando FTS5 sanitizado y paginación (`BE-22`). |
| `obtener_producto_detalle` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Obtiene el detalle completo de un producto. |
| `guardar_producto` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza un producto con sus códigos, variantes, lotes y combos. |
| `ajustar_stock` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Ajusta manualmente el stock dejando registro en kardex. |
| `listar_kardex` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista los movimientos de kardex de un producto o globales. |
| `previsualizar_aumento_masivo` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Previsualiza un aumento masivo de precios o costos. |
| `aplicar_aumento_masivo` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Aplica un aumento masivo de precios o costos con registro en historial. |
| `listar_historial_precios` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista el historial de cambios de precios y costos (oculta costos sin `catalog.see_cost`). |
| `listar_promociones` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista las promociones comerciales configuradas. |
| `guardar_promocion` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una promoción comercial. |
| `obtener_config_balanza` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Obtiene la configuración de balanzas EAN-13. |
| `guardar_config_balanza` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/catalogo.rs` | Guarda la configuración de balanzas EAN-13. |
| `parsear_etiqueta_balanza` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/catalogo.rs` | Interpreta una etiqueta EAN-13 de balanza según la configuración activa. |
| `resolver_codigo_barras_pos` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/catalogo.rs` | Resuelve un código escaneado en el POS (balanza EAN-13, código de barras/bulto o SKU). |
| `listar_proveedores` | Sync | Sí | `suppliers.manage` o `purchases.manage` | `src-tauri/src/comandos/catalogo.rs` | Lista proveedores (requiere `suppliers.manage` o `purchases.manage`, `BE-06`). |
| `guardar_proveedor` | Sync | Sí | `suppliers.manage` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza un proveedor. |
| `registrar_compra` | Sync | Sí | `purchases.manage` | `src-tauri/src/comandos/catalogo.rs` | Registra una compra multi-ítem a proveedor. |
| `listar_compras` | Sync | Sí | `purchases.manage` o `reports.view` | `src-tauri/src/comandos/catalogo.rs` | Lista las compras recientes (requiere `purchases.manage` o `reports.view`, `BE-06`). |
| `registrar_pago_proveedor` | Sync | Sí | `purchases.manage` | `src-tauri/src/comandos/catalogo.rs` | Registra un pago a proveedor. |
| `listar_movimientos_proveedor` | Sync | Sí | `suppliers.manage` o `purchases.manage` | `src-tauri/src/comandos/catalogo.rs` | Lista movimientos de cuenta corriente de un proveedor (requiere `suppliers.manage` o `purchases.manage`, `BE-06`). |
| `obtener_ultimo_costo_producto` | Sync | Sí | `purchases.manage` o `catalog.see_cost` | `src-tauri/src/comandos/catalogo.rs` | Obtiene el costo actual y el último costo de compra de un producto. |
| `guardar_imagen_producto` | Async | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Guarda y optimiza una imagen de producto a WebP (`thumb` 160px y `full` 800px, sin EXIF) fuera de `Mutex<Connection>` y del hilo principal. |
| `guardar_imagen_variante` | Async | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Guarda y optimiza una imagen de variante a WebP (`thumb` 160px y `full` 800px, sin EXIF) fuera de `Mutex<Connection>` y del hilo principal. |
| `eliminar_imagen_producto` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Quita la referencia de imagen de un producto. |
| `eliminar_imagen_variante` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Quita la referencia de imagen de una variante. |
| `obtener_imagen_data_url` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/catalogo.rs` | Devuelve una imagen WebP almacenada como `data:image/webp;base64,...` (sin ampliar CSP). |
| `limpiar_imagenes_huerfanas` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/catalogo.rs` | Elimina archivos WebP huérfanos no referenciados por ningún producto ni variante. |
| `previsualizar_proximo_sku` | Sync | Sí | `catalog.view` o `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Previsualiza el próximo SKU según el modo configurado en `perfil_comercio`. |
| `generar_skus_faltantes` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Asigna SKU automático a todos los productos sin SKU o con prefijo temporal `TMP-*`. |
| `previsualizar_importacion_csv` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Previsualiza una importación masiva CSV antes de persistir cambios. |
| `importar_productos_csv` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Importa productos desde CSV de forma transaccional. |
| `listar_series_producto` | Sync | Sí | `catalog.view` | `src-tauri/src/comandos/catalogo.rs` | Lista los números de serie/garantía asociados a un producto. |
| `guardar_serie_producto` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza un número de serie/garantía de producto. |
| `obtener_config_escaner_hid` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/escaner.rs` | Obtiene la configuración persistida del lector USB HID (requiere sesión válida). |
| `guardar_config_escaner_hid` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/escaner.rs` | Guarda la configuración del lector USB HID (requiere `config.manage`). |
| `obtener_estado_escaner_movil` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Obtiene el estado actual del servidor de escáner móvil LAN (`pos.sell`, `catalog.edit` o `config.manage`). |
| `iniciar_servidor_escaner_movil` | Async | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Inicia el servidor HTTPS (Vía A) y HTTP fallback (Vía B) bajo demanda (`pos.sell`, `catalog.edit` o `config.manage`). |
| `extender_sesion_escaner_movil` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Extiende la sesión del escáner móvil activo, regenera el token maestro y devuelve el nuevo QR (`pos.sell`, `catalog.edit` o `config.manage`). |
| `detener_servidor_escaner_movil` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Detiene el servidor LAN de escáner móvil y revoca tokens activos (`pos.sell`, `catalog.edit` o `config.manage`). |
| `cambiar_modo_escaner_movil` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Cambia el modo operativo del servidor activo (`pos.sell`, `catalog.edit` o `config.manage`). |
| `aprobar_dispositivo_escaner` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Aprueba un celular pendiente tras verificar su código SAS (`pos.sell`, `catalog.edit` o `config.manage`). |
| `revocar_dispositivo_escaner` | Sync | Sí | `pos.sell` o `catalog.edit` o `config.manage` | `src-tauri/src/comandos/escaner.rs` | Revoca un celular conectado o todos (`"*"`) (`pos.sell`, `catalog.edit` o `config.manage`). |
| `listar_conteos_moviles` | Sync | Sí | `catalog.edit` o `catalog.view` o `pos.sell` | `src-tauri/src/comandos/escaner.rs` | Lista los borradores de conteo móvil (`catalog.edit`, `catalog.view` o `pos.sell`). |
| `aplicar_conteo_movil` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/escaner.rs` | Aplica borradores de conteo móvil al stock real vía Kardex (requiere `catalog.edit`). `modo_conteo` acepta `"sumar"` (por defecto seguro si se omite) o `"fijar"` (permite `0`). |
| `descartar_conteo_movil` | Sync | Sí | `catalog.edit` | `src-tauri/src/comandos/escaner.rs` | Descarta borradores de conteo móvil sin modificar stock (requiere `catalog.edit`). |
| `obtener_comando_firewall_escaner` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/escaner.rs` | Devuelve el comando de ayuda de Firewall de Windows (perfil `Private` únicamente; nunca eleva UAC). |
| `obtener_perfil_comercio` | Sync | Sí | Público (perfil mínimo); completo con sesión activa | `src-tauri/src/comandos/mod.rs` | Devuelve el perfil completo del comercio con sesión válida, o la versión pública mínima sin sesión. |
| `guardar_perfil_comercio` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/mod.rs` | Valida y actualiza el perfil completo del comercio (requiere `config.manage`). |
| `guardar_preferencias_ui` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/mod.rs` | Actualiza tema, paleta y preferencias de interfaz del comercio (requiere solo sesión activa). |
| `registrar_error_front` | Sync | Sí | Sin `exigir_permiso` explícito | `src-tauri/src/comandos/mod.rs` | Registra un error del frontend en `registro_errores` sin exigir sesión (un crash puede ocurrir antes del login), aplicando sanitización, deduplicación, rate-limit y truncado. |
| `obtener_estado_sistema` | Sync | Sí | Público (mínimo); conteos con sesión; `ruta_bd` con `config.manage` | `src-tauri/src/comandos/mod.rs` | Devuelve el estado operativo del sistema. Sin sesión oculta `ruta_bd` y conteos; `ruta_bd` y `verificar_integridad = true` requieren `config.manage` (`BE-06`). |
| `actualizar_modulos_rubro` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/mod.rs` | Actualiza el perfil multirubro y los módulos activos en una sola transacción auditada (`BE-34`). |
| `obtener_preset_rubro` | Sync | Sí | Público (lectura estática de preset) | `src-tauri/src/comandos/mod.rs` | Devuelve la configuración de módulos sugerida para un perfil de rubro. |
| `migrar_desde_legacy_json` | Sync | Sí | `backup.manage` | `src-tauri/src/comandos/mod.rs` | Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite (requiere `backup.manage`). |
| `crear_respaldo_manual` | Async | Sí | `backup.manage` | `src-tauri/src/comandos/mod.rs` | Genera un respaldo SQLite consistente en caliente unificado en `<dir_datos>/respaldos/` fuera del hilo principal (`backup.manage`). |
| `obtener_config_impresora` | Sync | Sí | `prints.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Obtiene la configuración de la impresora térmica. |
| `guardar_config_impresora` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Guarda la configuración de la impresora térmica. |
| `imprimir_ticket_prueba` | Async | Sí | `prints.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Imprime un ticket térmico de prueba usando la configuración activa y `perfil_comercio` real fuera del hilo principal. |
| `listar_impresoras_sistema` | Async | Sí | `prints.manage` o `config.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Enumera las impresoras reales instaladas en el sistema operativo fuera del hilo principal. |
| `obtener_comprobante_venta` | Sync | Sí | `sales.view` o `pos.sell` | `src-tauri/src/comandos/reportes_impresion.rs` | Construye el DTO estructurado completo de un comprobante de venta (RG 1415 `X` o fiscal real). |
| `imprimir_venta_ticket` | Async | Sí | `prints.manage` o `pos.sell` | `src-tauri/src/comandos/reportes_impresion.rs` | Imprime el ticket térmico ESC/POS de una venta fuera del hilo principal. |
| `imprimir_reporte_z` | Async | Sí | `cash.close` o `reports.view` o `prints.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Imprime el Reporte Z térmico correspondiente a un turno de caja fuera del hilo principal. |
| `exportar_csv_reporte` | Sync | Sí | Según `tipo`: `sales.view` (ventas) / `catalog.view` (stock) / `customers.manage` (clientes) / `reports.view` (otros) | `src-tauri/src/comandos/reportes_impresion.rs` | Exporta reportes operativos en CSV UTF-8 con BOM y `;` (neutralizando formula injection). |
| `abrir_cajon_dinero` | Async | Sí | `cash.movement` | `src-tauri/src/comandos/reportes_impresion.rs` | Envía el pulso de apertura al cajón de dinero conectado a la impresora térmica fuera del hilo principal. |
| `generar_etiqueta_geometria` | Sync | Sí | `prints.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Genera la geometría estructurada (JSON) de un código EAN-13 o Code 128B para renderizado JSX sin XSS (`BE-30`). |
| `generar_reporte_pnl` | Sync | Sí | `reports.view` | `src-tauri/src/comandos/reportes_impresion.rs` | Genera el reporte P&L real, ranking ABC y alertas operativas para un rango de fechas. |
| `obtener_config_respaldo` | Sync | Sí | `backup.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Obtiene la configuración de respaldos comprimidos. |
| `guardar_config_respaldo` | Sync | Sí | `backup.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Guarda la configuración de respaldos comprimidos. |
| `crear_respaldo_comprimido` | Async | Sí | `backup.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Crea un respaldo SQLite comprimido `.sqlite.gz` aplicando retención (`BE-33`) sin retener el `Mutex<Connection>` ni bloquear el hilo principal (`P1-14`, `N-P1-22`). |
| `obtener_alertas_operativas` | Sync | Sí | `pos.sell` o `cash.open` o `reports.view` | `src-tauri/src/comandos/reportes_impresion.rs` | Devuelve alertas operativas reales del negocio (turno abierto de día anterior, stock, lotes, respaldos, ARCA). |
| `descartar_alerta` | Sync | Sí | `pos.sell` o `cash.open` o `reports.view` | `src-tauri/src/comandos/reportes_impresion.rs` | Descarta (indefinidamente o por `horas_snooze`) una alerta operativa y registra auditoría. |
| `restaurar_alertas_descartadas` | Sync | Sí | `pos.sell` o `cash.open` o `reports.view` | `src-tauri/src/comandos/reportes_impresion.rs` | Restaura una alerta descartada puntual (`id` + `clave_entidad`) o todas las permitidas al rol. |
| `buscar_rapido_global` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/reportes_impresion.rs` | Búsqueda rápida unificada para la paleta de comandos `Ctrl+K` (filtrada estrictamente por RBAC). |
| `exportar_diagnostico_soporte` | Async | Sí | `config.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Exporta diagnóstico técnico limpio en JSON sin secretos ni hashes fuera del hilo principal (`config.manage`). |
| `listar_respaldos` | Sync | Sí | `backup.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Lista los respaldos guardados en disco (`BE-33`). |
| `restaurar_respaldo` | Async | Sí | `backup.manage` | `src-tauri/src/comandos/reportes_impresion.rs` | Restaura atómicamente un respaldo fuera del hilo principal, invalida caché de integridad, detiene el escáner móvil y revoca sesiones (`BE-15`, `N-P1-23`). |
| `listar_catalogo_permisos` | Sync | Sí | Público (pantalla de login) | `src-tauri/src/comandos/seguridad.rs` | Devuelve el catálogo oficial de permisos granulares en español. |
| `listar_usuarios_login` | Sync | Sí | Público (pantalla de login) | `src-tauri/src/comandos/seguridad.rs` | Devuelve la lista mínima de usuarios activos con PIN para la pantalla de ingreso. |
| `obtener_sesion_actual` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/seguridad.rs` | Resuelve el contexto de sesión efectivo a partir del token guardado en el cliente. |
| `iniciar_sesion` | Async | Sí | Público (login + rate-limit) | `src-tauri/src/comandos/seguridad.rs` | Inicia sesión con usuario y PIN (Argon2id fuera del lock y del hilo principal + rate-limiting). |
| `cerrar_sesion` | Sync | Sí | Sin `exigir_permiso` explícito | `src-tauri/src/comandos/seguridad.rs` | Cierra y revoca la sesión activa; detiene el escáner móvil solo si el token correspondía a una sesión válida. |
| `listar_supervisores_autorizacion` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/seguridad.rs` | Lista los supervisores activos con PIN que poseen el permiso requerido (`BE-19`). |
| `autorizar_supervisor` | Async | Sí | Sesión activa | `src-tauri/src/comandos/seguridad.rs` | Solicita autorización puntual con PIN de supervisor fuera del lock y del hilo principal (`BE-04`, `BE-19`, `N-P1-22`). |
| `obtener_config_seguridad` | Sync | Sí | `config.manage` o `users.manage` | `src-tauri/src/comandos/seguridad.rs` | Lee las políticas de seguridad vigentes (requiere `config.manage` o `users.manage`, `BE-06`). |
| `actualizar_config_seguridad` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/seguridad.rs` | Actualiza las políticas de acceso (requiere `config.manage`). |
| `listar_roles` | Sync | Sí | `roles.manage` o `users.manage` | `src-tauri/src/comandos/seguridad.rs` | Lista roles con su matriz de permisos (requiere `roles.manage` o `users.manage`). |
| `guardar_rol` | Sync | Sí | `roles.manage` | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un rol y sus permisos (requiere `roles.manage`). |
| `eliminar_rol` | Sync | Sí | `roles.manage` | `src-tauri/src/comandos/seguridad.rs` | Elimina un rol personalizado sin usuarios asignados (requiere `roles.manage`). |
| `listar_usuarios` | Sync | Sí | `users.manage` | `src-tauri/src/comandos/seguridad.rs` | Lista todos los usuarios del sistema sin exponer hashes (requiere `users.manage`). |
| `guardar_usuario` | Async | Sí | `users.manage` | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un usuario y su PIN Argon2id fuera del lock SQLite y del hilo IPC síncrono (`users.manage`). |
| `listar_auditoria` | Sync | Sí | `audit.view` | `src-tauri/src/comandos/seguridad.rs` | Consulta el registro inmutable de auditoría (requiere `audit.view`). |
| `listar_medios_pago` | Sync | Sí | Público si `solo_activos = true`; sesión activa si `false` | `src-tauri/src/comandos/transacciones.rs` | Lista los medios de pago configurados dinámicamente (exige sesión si `!solo_activos`). |
| `listar_denominaciones_efectivo` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/transacciones.rs` | Lista las denominaciones de billetes/monedas para arqueo (requiere sesión válida). |
| `listar_productos_pos` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Lista productos activos para el catálogo rápido del POS. |
| `obtener_carrito_y_esperas` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Obtiene el carrito activo y los tickets en espera persistidos en SQLite. |
| `guardar_carrito_activo` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Persiste el carrito activo actual. |
| `aparcar_carrito` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Pone en espera el carrito actual y limpia el ticket activo. |
| `retomar_carrito` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Retoma un ticket en espera. |
| `descartar_carrito_espera` | Sync | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Descarta un ticket en espera de forma atómica sin tocar el carrito activo (A2). |
| `confirmar_venta` | Async | Sí | `pos.sell` | `src-tauri/src/comandos/transacciones.rs` | Confirma una venta en una única transacción ACID (requiere `pos.sell`). Si `impresion_automatica` está activa y falla la impresora, NO revierte la venta e informa en `advertencia_impresion`. La impresión TCP/Spooler se ejecuta en `spawn_blocking` fuera de `Mutex<Connection>` y del hilo IPC. |
| `listar_ventas` | Sync | Sí | `sales.view` | `src-tauri/src/comandos/transacciones.rs` | Lista ventas con filtros combinables (requiere `sales.view`). |
| `obtener_venta_detalle` | Sync | Sí | `sales.view` | `src-tauri/src/comandos/transacciones.rs` | Obtiene el detalle completo de un ticket de venta (requiere `sales.view`). |
| `anular_venta` | Sync | Sí | `sales.void` | `src-tauri/src/comandos/transacciones.rs` | Anula una venta sin devoluciones previas (requiere `sales.void`). |
| `registrar_devolucion` | Sync | Sí | `sales.return` | `src-tauri/src/comandos/transacciones.rs` | Registra una devolución parcial o total prorrateada (requiere `sales.return`). |
| `listar_devoluciones` | Sync | Sí | `sales.view` | `src-tauri/src/comandos/transacciones.rs` | Lista el historial de devoluciones (requiere `sales.view`; enmascara costos sin `catalog.see_cost`). |
| `obtener_turno_activo` | Sync | Sí | Sesión activa | `src-tauri/src/comandos/transacciones.rs` | Obtiene el turno de caja abierto actualmente (si existe). |
| `abrir_turno` | Sync | Sí | `cash.open` | `src-tauri/src/comandos/transacciones.rs` | Abre un nuevo turno de caja (requiere `cash.open`). |
| `registrar_movimiento_caja` | Sync | Sí | `cash.movement` | `src-tauri/src/comandos/transacciones.rs` | Registra un ingreso, egreso o retiro manual en caja (requiere `cash.movement`). |
| `anular_movimiento_caja` | Sync | Sí | `cash.movement` | `src-tauri/src/comandos/transacciones.rs` | Anula un movimiento manual de un turno abierto (requiere `cash.movement`). |
| `cerrar_turno` | Async | Sí | `cash.close` | `src-tauri/src/comandos/transacciones.rs` | Cierra el turno de caja activo con conteo por billetes o monto directo (requiere `cash.close`). Si `respaldar_al_cerrar_turno` está activo, dispara el respaldo **fuera del lock SQLite** y del hilo principal. |
| `listar_turnos` | Sync | Sí | `sales.view` o `cash.open` o `reports.view` | `src-tauri/src/comandos/transacciones.rs` | Lista los últimos turnos de caja (requiere `sales.view`, `cash.open` o `reports.view`, `BE-06`). |
| `listar_clientes` | Sync | Sí | `pos.sell` o `customers.manage` o `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Lista clientes activos (requiere `pos.sell`, `customers.manage` o `quotes.manage`, `BE-06`). |
| `guardar_cliente` | Sync | Sí | `customers.manage` | `src-tauri/src/comandos/transacciones.rs` | Crea o actualiza un cliente (requiere `customers.manage`). |
| `obtener_libro_cliente` | Sync | Sí | `customers.manage` o `audit.view` | `src-tauri/src/comandos/transacciones.rs` | Obtiene el libro de cuenta corriente conciliado (requiere `customers.manage` o `audit.view`, `BE-06`). |
| `exportar_datos_cliente` | Sync | Sí | `audit.view` | `src-tauri/src/comandos/transacciones.rs` | Exporta los datos personales y el historial asociado de un cliente (Ley 25.326; requiere `audit.view`, `BED-020`). |
| `anonimizar_cliente` | Sync | Sí | `config.manage` | `src-tauri/src/comandos/transacciones.rs` | Anonimiza los datos personales de un cliente preservando integridad contable (Ley 25.326; requiere `config.manage`, `BED-020`). |
| `registrar_pago_cliente` | Sync | Sí | `customers.manage` | `src-tauri/src/comandos/transacciones.rs` | Registra un cobro o seña a cuenta de un cliente (requiere `customers.manage`). |
| `anular_pago_cliente` | Sync | Sí | `sales.void` | `src-tauri/src/comandos/transacciones.rs` | Anula un cobro o seña de cliente por ID exacto (requiere `sales.void`). |
| `listar_presupuestos` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Lista presupuestos con cálculo real de vencimiento (requiere `quotes.manage`). |
| `obtener_presupuesto` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Obtiene el detalle completo de un presupuesto (oculta costos sin `catalog.see_cost`). |
| `guardar_presupuesto` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Crea o actualiza un presupuesto (requiere `quotes.manage`). |
| `reabrir_presupuesto` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Reabre un presupuesto convertido (requiere `quotes.manage`). |
| `eliminar_presupuesto` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Elimina un presupuesto (requiere `quotes.manage`). |
| `preparar_conversion_presupuesto` | Sync | Sí | `quotes.manage` | `src-tauri/src/comandos/transacciones.rs` | Prepara un presupuesto para cargarse en el carrito del POS. |
| `obtener_historial_cambios` | Sync | Sí | Sin `exigir_permiso` explícito | `src-tauri/src/actualizador/mod.rs` | Devuelve el historial local de versiones embebido desde `CHANGELOG.md`. Accesible tanto con sesión iniciada como antes del login. |
| `verificar_actualizacion` | Async | Sí | Público (consulta de versión) | `src-tauri/src/actualizador/mod.rs` | Consulta el endpoint oficial de GitHub Releases (`latest.json`) sin interrumpir la operación. Permite invocarse antes del login para informar versiones disponibles. |
| `instalar_actualizacion` | Async | Sí | `config.manage` | `src-tauri/src/actualizador/mod.rs` | Descarga, instala la actualización disponible emitiendo progreso en vivo, detiene hilos de fondo, hace checkpoint WAL y reinicia Mostrador. Requiere permiso `config.manage` (`BE-06`). |
