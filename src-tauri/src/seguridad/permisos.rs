//! Catálogo oficial de permisos granulares de Mostrador (100% en español).

use serde::Serialize;

/// Descripción de un permiso configurable para la matriz de roles.
#[derive(Debug, Clone, Serialize)]
pub struct PermisoInfo {
    /// Clave estable usada por los comandos IPC (por ejemplo `sales.void`).
    pub codigo: &'static str,
    /// Grupo funcional para mostrar en la interfaz.
    pub grupo: &'static str,
    /// Nombre corto legible en español.
    pub nombre: &'static str,
    /// Explicación breve de qué habilita el permiso.
    pub descripcion: &'static str,
}

/// Permisos que nunca pueden quitarse del rol de sistema `admin`.
pub const PERMISOS_PROTEGIDOS_ADMIN: &[&str] = &["config.manage", "users.manage", "roles.manage"];

/// Catálogo completo de permisos granulares del sistema.
pub const CATALOGO_PERMISOS: &[PermisoInfo] = &[
    // POS y Ventas
    PermisoInfo {
        codigo: "pos.sell",
        grupo: "POS y Ventas",
        nombre: "Registrar ventas",
        descripcion: "Operar el punto de venta y cobrar tickets.",
    },
    PermisoInfo {
        codigo: "pos.discount",
        grupo: "POS y Ventas",
        nombre: "Aplicar descuentos",
        descripcion: "Aplicar descuentos manuales en caja.",
    },
    PermisoInfo {
        codigo: "pos.price_override",
        grupo: "POS y Ventas",
        nombre: "Modificar precios en caja",
        descripcion: "Cambiar el precio unitario de una línea al vender.",
    },
    PermisoInfo {
        codigo: "sales.view",
        grupo: "POS y Ventas",
        nombre: "Ver historial de ventas",
        descripcion: "Consultar tickets emitidos y reimprimir comprobantes.",
    },
    PermisoInfo {
        codigo: "sales.void",
        grupo: "POS y Ventas",
        nombre: "Anular ventas",
        descripcion: "Anular tickets confirmados y restaurar stock.",
    },
    PermisoInfo {
        codigo: "sales.return",
        grupo: "POS y Ventas",
        nombre: "Procesar devoluciones",
        descripcion: "Registrar devoluciones parciales o totales y reembolsos.",
    },
    PermisoInfo {
        codigo: "quotes.manage",
        grupo: "POS y Ventas",
        nombre: "Gestionar presupuestos",
        descripcion: "Crear, editar, convertir y reabrir presupuestos.",
    },
    PermisoInfo {
        codigo: "prints.manage",
        grupo: "POS y Ventas",
        nombre: "Imprimir tickets y etiquetas",
        descripcion: "Enviar comprobantes térmicos y generar etiquetas.",
    },
    // Caja y Tesorería
    PermisoInfo {
        codigo: "cash.open",
        grupo: "Caja y Tesorería",
        nombre: "Abrir turno de caja",
        descripcion: "Iniciar turno con fondo inicial.",
    },
    PermisoInfo {
        codigo: "cash.close",
        grupo: "Caja y Tesorería",
        nombre: "Cerrar turno de caja",
        descripcion: "Ejecutar arqueo y generar Reporte Z.",
    },
    PermisoInfo {
        codigo: "cash.movement",
        grupo: "Caja y Tesorería",
        nombre: "Movimientos manuales de caja",
        descripcion: "Registrar ingresos, egresos, gastos y retiros.",
    },
    PermisoInfo {
        codigo: "cash.view_expected",
        grupo: "Caja y Tesorería",
        nombre: "Ver efectivo esperado",
        descripcion: "Visualizar el saldo teórico de caja antes del cierre.",
    },
    // Catálogo y Compras
    PermisoInfo {
        codigo: "catalog.view",
        grupo: "Catálogo y Compras",
        nombre: "Consultar catálogo",
        descripcion: "Ver productos, precios de venta y stock.",
    },
    PermisoInfo {
        codigo: "catalog.edit",
        grupo: "Catálogo y Compras",
        nombre: "Editar catálogo y stock",
        descripcion: "Crear, editar, desactivar productos y ajustar inventario.",
    },
    PermisoInfo {
        codigo: "catalog.see_cost",
        grupo: "Catálogo y Compras",
        nombre: "Ver costos y márgenes",
        descripcion: "Visualizar costos de reposición y rentabilidad por artículo.",
    },
    PermisoInfo {
        codigo: "purchases.manage",
        grupo: "Catálogo y Compras",
        nombre: "Gestionar compras",
        descripcion: "Emitir órdenes de compra y recibir mercadería.",
    },
    PermisoInfo {
        codigo: "suppliers.manage",
        grupo: "Catálogo y Compras",
        nombre: "Gestionar proveedores",
        descripcion: "Administrar datos y cuentas corrientes de proveedores.",
    },
    // Clientes
    PermisoInfo {
        codigo: "customers.manage",
        grupo: "Clientes",
        nombre: "Gestionar clientes y cobros",
        descripcion: "Dar de alta clientes y registrar cobros de cuenta corriente.",
    },
    PermisoInfo {
        codigo: "customers.credit_limit",
        grupo: "Clientes",
        nombre: "Cambiar límites de crédito",
        descripcion: "Modificar el tope de deuda permitido en cuenta corriente.",
    },
    // Gerencia y Sistema
    PermisoInfo {
        codigo: "reports.view",
        grupo: "Gerencia y Sistema",
        nombre: "Ver reportes y P&L",
        descripcion: "Acceder a estadísticas de venta, stock y rentabilidad.",
    },
    PermisoInfo {
        codigo: "config.manage",
        grupo: "Gerencia y Sistema",
        nombre: "Configurar el comercio",
        descripcion: "Cambiar parámetros generales, módulos de rubro y seguridad.",
    },
    PermisoInfo {
        codigo: "users.manage",
        grupo: "Gerencia y Sistema",
        nombre: "Gestionar usuarios",
        descripcion: "Crear usuarios, asignar roles y restablecer PINs.",
    },
    PermisoInfo {
        codigo: "roles.manage",
        grupo: "Gerencia y Sistema",
        nombre: "Gestionar roles y permisos",
        descripcion: "Administrar la matriz de permisos por rol.",
    },
    PermisoInfo {
        codigo: "audit.view",
        grupo: "Gerencia y Sistema",
        nombre: "Ver auditoría",
        descripcion: "Consultar el registro histórico de acciones sensibles.",
    },
    PermisoInfo {
        codigo: "backup.manage",
        grupo: "Gerencia y Sistema",
        nombre: "Respaldos y migraciones",
        descripcion: "Crear respaldos en caliente y restaurar o migrar datos.",
    },
];

/// Verifica si un código de permiso pertenece al catálogo oficial.
#[must_use]
pub fn es_permiso_valido(codigo: &str) -> bool {
    CATALOGO_PERMISOS.iter().any(|p| p.codigo == codigo)
}
