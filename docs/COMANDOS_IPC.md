# Comandos IPC (Tauri v2)

> **Archivo generado automáticamente** por `scripts/generar-docs.mjs`. No editar a mano.

| Comando | Tipo | Origen | Descripción |
| --- | --- | --- | --- |
| `obtener_config_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Obtiene la configuración ARCA (nunca retorna la clave privada). |
| `guardar_config_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Guarda la configuración ARCA validando el CUIT emisor (Módulo 11). |
| `cargar_credencial_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Carga y valida el certificado X.509 PEM y/o la clave privada PEM en `<data_dir>/certificados/`. |
| `listar_cola_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Lista los comprobantes recientes en la cola outbox offline `cola_arca`. |
| `encolar_venta_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Encola una venta existente para facturación electrónica ARCA. |
| `procesar_cola_arca` | Sync | `src-tauri/src/comandos/arca.rs` | Procesa los comprobantes pendientes en `cola_arca`. |
| `obtener_config_cobro_digital` | Sync | `src-tauri/src/comandos/arca.rs` | Obtiene la configuración de cobros digitales (QR interoperable y Mercado Pago). |
| `guardar_config_cobro_digital` | Sync | `src-tauri/src/comandos/arca.rs` | Guarda la configuración de cobros digitales. |
| `generar_qr_cobro` | Sync | `src-tauri/src/comandos/arca.rs` | Genera un payload QR interoperable EMVCo con CRC-16/CCITT-FALSE exacto. |
| `listar_categorias` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista categorías de productos. |
| `guardar_categoria` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una categoría. |
| `listar_unidades` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista unidades de medida. |
| `guardar_unidad` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una unidad de medida. |
| `listar_alicuotas_iva` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista alícuotas de IVA oficiales ARCA. |
| `listar_listas_precios` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista listas de precios. |
| `guardar_lista_precio` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una lista de precios. |
| `listar_productos_catalogo` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista productos del catálogo con filtros opcionales. |
| `obtener_producto_detalle` | Sync | `src-tauri/src/comandos/catalogo.rs` | Obtiene el detalle completo de un producto. |
| `guardar_producto` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza un producto con sus códigos, variantes, lotes y combos. |
| `ajustar_stock` | Sync | `src-tauri/src/comandos/catalogo.rs` | Ajusta manualmente el stock dejando registro en kardex. |
| `listar_kardex` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista los movimientos de kardex de un producto o globales. |
| `previsualizar_aumento_masivo` | Sync | `src-tauri/src/comandos/catalogo.rs` | Previsualiza un aumento masivo de precios o costos. |
| `aplicar_aumento_masivo` | Sync | `src-tauri/src/comandos/catalogo.rs` | Aplica un aumento masivo de precios o costos con registro en historial. |
| `listar_historial_precios` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista el historial de cambios de precios y costos. |
| `listar_promociones` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista las promociones comerciales configuradas. |
| `guardar_promocion` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza una promoción comercial. |
| `obtener_config_balanza` | Sync | `src-tauri/src/comandos/catalogo.rs` | Obtiene la configuración de balanzas EAN-13. |
| `guardar_config_balanza` | Sync | `src-tauri/src/comandos/catalogo.rs` | Guarda la configuración de balanzas EAN-13. |
| `parsear_etiqueta_balanza` | Sync | `src-tauri/src/comandos/catalogo.rs` | Interpreta una etiqueta EAN-13 de balanza según la configuración activa. |
| `resolver_codigo_barras_pos` | Sync | `src-tauri/src/comandos/catalogo.rs` | Resuelve un código escaneado en el POS (balanza EAN-13, código de barras/bulto o SKU). |
| `listar_proveedores` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista proveedores. |
| `guardar_proveedor` | Sync | `src-tauri/src/comandos/catalogo.rs` | Crea o actualiza un proveedor. |
| `registrar_compra` | Sync | `src-tauri/src/comandos/catalogo.rs` | Registra una compra multi-ítem a proveedor. |
| `listar_compras` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista las compras recientes. |
| `registrar_pago_proveedor` | Sync | `src-tauri/src/comandos/catalogo.rs` | Registra un pago a proveedor. |
| `listar_movimientos_proveedor` | Sync | `src-tauri/src/comandos/catalogo.rs` | Lista movimientos de cuenta corriente de un proveedor. |
| `obtener_estado_sistema` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve el estado operativo del sistema: versión, ruta SQLite, modo WAL, integridad y conteos. |
| `actualizar_modulos_rubro` | Sync | `src-tauri/src/comandos/mod.rs` | Actualiza el perfil multirubro y los módulos activos del comercio (requiere `config.manage`). |
| `obtener_preset_rubro` | Sync | `src-tauri/src/comandos/mod.rs` | Devuelve la configuración de módulos sugerida para un perfil de rubro. |
| `migrar_desde_legacy_json` | Sync | `src-tauri/src/comandos/mod.rs` | Importa un respaldo `mostrador.json` (prototipo Blood v1–v7) dentro de SQLite (requiere `backup.manage`). |
| `crear_respaldo_manual` | Sync | `src-tauri/src/comandos/mod.rs` | Genera un respaldo SQLite consistente en caliente en la carpeta `backups/` (requiere `backup.manage`). |
| `obtener_config_impresora` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Obtiene la configuración de la impresora térmica. |
| `guardar_config_impresora` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Guarda la configuración de la impresora térmica. |
| `imprimir_ticket_prueba` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Imprime un ticket térmico de prueba usando la configuración activa. |
| `abrir_cajon_dinero` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Envía el pulso de apertura al cajón de dinero conectado a la impresora térmica. |
| `generar_etiqueta_svg` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Genera un código de barras vectorial SVG (EAN-13 o Code 128B). |
| `generar_reporte_pnl` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Genera el reporte P&L real, ranking ABC y alertas operativas para un rango de fechas. |
| `obtener_config_respaldo` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Obtiene la configuración de respaldos comprimidos. |
| `guardar_config_respaldo` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Guarda la configuración de respaldos comprimidos. |
| `crear_respaldo_comprimido` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Crea un respaldo SQLite comprimido `.sqlite.gz` aplicando retención. |
| `listar_respaldos` | Sync | `src-tauri/src/comandos/reportes_impresion.rs` | Lista los respaldos guardados en disco. |
| `listar_catalogo_permisos` | Sync | `src-tauri/src/comandos/seguridad.rs` | Devuelve el catálogo oficial de permisos granulares en español. |
| `listar_usuarios_login` | Sync | `src-tauri/src/comandos/seguridad.rs` | Devuelve la lista mínima de usuarios activos con PIN para la pantalla de ingreso. |
| `obtener_sesion_actual` | Sync | `src-tauri/src/comandos/seguridad.rs` | Resuelve el contexto de sesión efectivo a partir del token guardado en el cliente. |
| `iniciar_sesion` | Sync | `src-tauri/src/comandos/seguridad.rs` | Inicia sesión con usuario y PIN (Argon2id + rate-limiting) y devuelve un token CSPRNG. |
| `cerrar_sesion` | Sync | `src-tauri/src/comandos/seguridad.rs` | Cierra y revoca la sesión activa. |
| `autorizar_supervisor` | Sync | `src-tauri/src/comandos/seguridad.rs` | Solicita autorización puntual con PIN de supervisor sin cambiar la sesión actual. |
| `obtener_config_seguridad` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lee las políticas de seguridad vigentes. |
| `actualizar_config_seguridad` | Sync | `src-tauri/src/comandos/seguridad.rs` | Actualiza las políticas de acceso (requiere `config.manage`). |
| `listar_roles` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lista roles con su matriz de permisos (requiere `roles.manage` o `users.manage`). |
| `guardar_rol` | Sync | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un rol y sus permisos (requiere `roles.manage`). |
| `eliminar_rol` | Sync | `src-tauri/src/comandos/seguridad.rs` | Elimina un rol personalizado sin usuarios asignados (requiere `roles.manage`). |
| `listar_usuarios` | Sync | `src-tauri/src/comandos/seguridad.rs` | Lista todos los usuarios del sistema sin exponer hashes (requiere `users.manage`). |
| `guardar_usuario` | Sync | `src-tauri/src/comandos/seguridad.rs` | Crea o actualiza un usuario y su PIN Argon2id (requiere `users.manage`). |
| `listar_auditoria` | Sync | `src-tauri/src/comandos/seguridad.rs` | Consulta el registro inmutable de auditoría (requiere `audit.view`). |
| `listar_medios_pago` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista los medios de pago configurados dinámicamente. |
| `guardar_medio_pago` | Sync | `src-tauri/src/comandos/transacciones.rs` | Crea o actualiza un medio de pago dinámico (requiere `config.manage`). |
| `listar_denominaciones_efectivo` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista las denominaciones de billetes/monedas para arqueo. |
| `listar_productos_pos` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista productos activos para el catálogo rápido del POS. |
| `obtener_carrito_y_esperas` | Sync | `src-tauri/src/comandos/transacciones.rs` | Obtiene el carrito activo y los tickets en espera persistidos en SQLite. |
| `guardar_carrito_activo` | Sync | `src-tauri/src/comandos/transacciones.rs` | Persiste el carrito activo actual. |
| `aparcar_carrito` | Sync | `src-tauri/src/comandos/transacciones.rs` | Pone en espera el carrito actual y limpia el ticket activo. |
| `retomar_carrito` | Sync | `src-tauri/src/comandos/transacciones.rs` | Retoma un ticket en espera. |
| `descartar_espera` | Sync | `src-tauri/src/comandos/transacciones.rs` | Descarta un ticket en espera. |
| `confirmar_venta` | Sync | `src-tauri/src/comandos/transacciones.rs` | Confirma una venta en una única transacción ACID (requiere `pos.sell`). |
| `listar_ventas` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista ventas con filtros combinables (requiere `sales.view`). |
| `obtener_venta_detalle` | Sync | `src-tauri/src/comandos/transacciones.rs` | Obtiene el detalle completo de un ticket de venta (requiere `sales.view`). |
| `anular_venta` | Sync | `src-tauri/src/comandos/transacciones.rs` | Anula una venta sin devoluciones previas (requiere `sales.void`). |
| `registrar_devolucion` | Sync | `src-tauri/src/comandos/transacciones.rs` | Registra una devolución parcial o total prorrateada (requiere `sales.return`). |
| `listar_devoluciones` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista el historial de devoluciones (requiere `sales.view`). |
| `obtener_turno_activo` | Sync | `src-tauri/src/comandos/transacciones.rs` | Obtiene el turno de caja abierto actualmente (si existe). |
| `abrir_turno` | Sync | `src-tauri/src/comandos/transacciones.rs` | Abre un nuevo turno de caja (requiere `cash.open`). |
| `registrar_movimiento_caja` | Sync | `src-tauri/src/comandos/transacciones.rs` | Registra un ingreso, egreso o retiro manual en caja (requiere `cash.movement`). |
| `anular_movimiento_caja` | Sync | `src-tauri/src/comandos/transacciones.rs` | Anula un movimiento manual de un turno abierto (requiere `cash.movement`). |
| `cerrar_turno` | Sync | `src-tauri/src/comandos/transacciones.rs` | Cierra el turno de caja activo con conteo por billetes o monto directo (requiere `cash.close`). |
| `listar_turnos` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista los últimos turnos de caja (requiere `sales.view` o `cash.open`). |
| `listar_clientes` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista clientes activos con filtro opcional. |
| `guardar_cliente` | Sync | `src-tauri/src/comandos/transacciones.rs` | Crea o actualiza un cliente (requiere `customers.manage`). |
| `obtener_libro_cliente` | Sync | `src-tauri/src/comandos/transacciones.rs` | Obtiene el libro de cuenta corriente conciliado de un cliente. |
| `registrar_pago_cliente` | Sync | `src-tauri/src/comandos/transacciones.rs` | Registra un cobro o seña a cuenta de un cliente (requiere `customers.manage`). |
| `anular_pago_cliente` | Sync | `src-tauri/src/comandos/transacciones.rs` | Anula un cobro o seña de cliente por ID exacto (requiere `sales.void`). |
| `listar_presupuestos` | Sync | `src-tauri/src/comandos/transacciones.rs` | Lista presupuestos con cálculo real de vencimiento (requiere `quotes.manage`). |
| `obtener_presupuesto` | Sync | `src-tauri/src/comandos/transacciones.rs` | Obtiene el detalle completo de un presupuesto. |
| `guardar_presupuesto` | Sync | `src-tauri/src/comandos/transacciones.rs` | Crea o actualiza un presupuesto (requiere `quotes.manage`). |
| `reabrir_presupuesto` | Sync | `src-tauri/src/comandos/transacciones.rs` | Reabre un presupuesto convertido (requiere `quotes.manage`). |
| `eliminar_presupuesto` | Sync | `src-tauri/src/comandos/transacciones.rs` | Elimina un presupuesto (requiere `quotes.manage`). |
| `preparar_conversion_presupuesto` | Sync | `src-tauri/src/comandos/transacciones.rs` | Prepara un presupuesto para cargarse en el carrito del POS. |
| `verificar_actualizacion` | Async | `src-tauri/src/actualizador/mod.rs` | Consulta el endpoint oficial de GitHub Releases (`latest.json`) sin interrumpir la operación. |
| `instalar_actualizacion` | Async | `src-tauri/src/actualizador/mod.rs` | Descarga, instala la actualización disponible, hace checkpoint WAL y reinicia Mostrador. |
