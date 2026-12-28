# Guía de Usuario — Mostrador (ArgenPOS Lite Local)

Manual práctico para dueños, encargados y cajeros en la versión **`v0.5.0`**.

---

## 1. Instalación y primeros pasos

1. Descargá `Mostrador_<versión>_x64-setup.exe` desde [GitHub Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutalo e instalá en modo usuario actual (no requiere permisos de administrador).
3. Al iniciar por primera vez:
   - Tu base de datos se crea automáticamente en **`%LOCALAPPDATA%\Mostrador\mostrador.sqlite`** (fuera de OneDrive).
   - La app abre directo en **Vender (POS)** o te ofrece el **asistente inicial guiado** para configurar nombre del comercio, rubro y tema (**Papel** claro / **Obsidiana** oscuro).
4. Desde **Configuración** podés:
   - Ajustar **Comercio y Ticket** (razón social, CUIT Módulo 11, condición IVA, dirección, ancho `58 mm` / `80 mm` / `A4`, pie de ticket, política de cambio y tema visual con vista previa en vivo).
   - Elegir tu **Rubro y Módulos** (*General, Kiosco, Almacén/Fiambrería, Indumentaria, Ferretería, Dietética/Farmacia o Electrónica*): los 8 módulos adaptan el menú, formularios, columnas y reglas de venta al instante.
   - Si venís del prototipo anterior, importar tu archivo **`mostrador.json`** (migración idempotente v1–v7).

---

## 2. Usuarios, roles y seguridad

Desde **Configuración → Usuarios y Permisos** (o el menú de usuario):
- Creá **roles personalizados** combinando 25 permisos granulares (*vender, aplicar descuentos, cambiar precios, anular, ver costos, ver efectivo esperado, administrar configuración, etc.*).
- Cargá los usuarios con su **PIN** (protegido con Argon2id).
- Cuando un cajero necesita realizar una acción restringida, aparece el diálogo de **autorización de supervisor** (emite un token de un solo uso válido por unos minutos).
- Los usuarios sin permiso de costos o arqueo nunca ven `Costo` ni el efectivo esperado antes de cerrar caja.

---

## 3. Catálogo, precios, balanzas, imágenes y compras

### Catálogo y Precios
- Búsqueda instantánea (**FTS5**) sobre una tabla virtualizada capaz de mostrar miles de artículos con fluidez.
- **Generador automático de SKU** configurable en 5 modos, **imágenes locales en WebP** (optimizadas y sin metadatos EXIF/GPS) y alícuotas de IVA (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`).
- Editores dedicados según los módulos activos: múltiples códigos de barras (bultos/cajas), **variantes**, **lotes/vencimientos (FEFO)**, **números de serie / garantía**, **combos**, **listas de precios** y **promociones**.
- **Aumento masivo** con porcentaje, redondeo, vista previa e historial inmutable.
- **Importación y exportación CSV (`es-AR`)** en UTF-8 con BOM y separador `;`, compatible con Excel.

### Balanzas, Compras y Proveedores
- Configurá prefijos EAN-13 (`20–29`), longitud del PLU y si la etiqueta codifica peso o importe (validando dígito verificador GS1 Módulo 10).
- Registrá proveedores (con validación CUIT Módulo 11) y **compras multi-ítem** que actualizan stock, kardex, lotes y costos de reposición.

---

## 4. Operación diaria en mostrador

1. **Caja**: abrí el turno ingresando el fondo inicial. Si un turno quedó abierto desde el día anterior, la app te muestra una alerta operativa.
2. **Vender (POS)**:
   - Atajos de teclado **`F1–F12`**, **`+/-`**, paleta rápida **`Ctrl+K`**, categorías y favoritos.
   - Escáner **USB HID** con cola serial, soporte `Tab`, protección de campos de texto y beep sonoro.
   - Poné tickets **en espera**, elegí cliente, aplicá descuentos autorizados y cobrá con **un medio o pagos N-mixtos** viendo ajuste y vuelto en vivo.
   - Para **Transferencias 3.0**, **Mercado Pago QR** o **Mercado Pago Point**, pulsá **Generar cobro** para abrir el código QR grande o enviar el pago a la terminal con actualización automática cada 3 segundos.
   - El total y **`Confirmar venta (F12)`** permanecen visibles sin hacer scroll en `1366×768` y `1024×768`.
3. **Presupuestos**: guardá un carrito como presupuesto con fecha/hora de vigencia y convertilo a venta cuando el cliente confirme.
4. **Ventas**: consultá tickets, **reimprimí** (`58 mm` / `80 mm` / `A4` o **Ticket de cambio** sin precios), anulá ventas sin devoluciones previas, procesá **devoluciones parciales** y revisá/reintentá el estado fiscal o **Ver QR**.
5. **Cierre de caja**: contá los **billetes ARS** por denominación y emití el **Reporte Z**.

---

## 5. Impresión térmica y etiquetas

Desde **Configuración → Impresora y Cajón** y **Etiquetas**:
- Modos: **Navegador/Sistema**, **Red TCP RAW (puerto 9100)** o **Windows RAW (`winspool.drv`)** para impresoras USB locales en Windows.
- Anchos **`58 mm`**, **`80 mm`** y **`A4`** con reglas `@page`, corte automático y apertura de cajón `ESC p`.
- Generador de etiquetas **EAN-13** y **Code 128B** por lote desde productos del catálogo.

> **Validación física recomendada:** si vas a usar una impresora térmica USB física o cajón de dinero en mostrador, realizá una prueba real con **Probar ticket** y **Abrir cajón** en el equipo del comercio antes de operar en hora pico.

---

## 6. Reportes P&L y respaldos automáticos

Desde **Reportes** y **Configuración → Respaldos**:
- Consultá **Ventas netas − CMV neto − Gastos operativos = Resultado neto**, medios de pago, **ranking ABC**, valorización de inventario, alertas de stock bajo y lotes por vencer.
- Configurá **respaldos automáticos comprimidos `.sqlite.gz`** (y `.imagenes.zip`) con retención y verificación de integridad. Podés **restaurar un respaldo** desde la interfaz de forma atómica.
- En **Configuración → Avanzado**, exportá un **diagnóstico de soporte JSON** (no incluye claves privadas, tokens ni hashes de PIN).

---

## 7. ARCA (ex-AFIP) y cobros digitales

Desde **Facturación**:
- **Comprobantes pendientes**: cola offline con `Último error`, `Intentos`, `Próximo reintento` (backoff `1m`, `5m`, `15m`, `1h`, `6h`), `Reintentar`, `Ver QR` y `Procesar pendientes`.
- **Facturación electrónica**: configurá ambiente (*Homologación* o *Producción*), CUIT emisor, razón social, punto de venta, condición frente al IVA y emisión automática opcional (incluye **`CondicionIVAReceptorId` RG 5616**, **Transparencia Fiscal RG 5614**, `AlicIva`, `CbtesAsoc` para notas de crédito y QR fiscal v1 `arca.gob.ar`).
- **Certificados**: cargá tu archivo `.crt`/`.pem` y clave `.key`. La app muestra el titular y fecha de vencimiento (alerta operativa si faltan `<= 30` días) y cifra la clave privada en Windows con **DPAPI `CurrentUser`**.
- **Transferencias 3.0 (QR)**: ingresá CUIT (Módulo 11), CBU/CVU de 22 dígitos (validado en vivo con doble DV BCRA), nombre y ciudad para generar QR interoperables EMVCo (`ar.com.coelsa`) escaneables.
- **Mercado Pago**: cargá tu **Token de acceso** (cifrado con DPAPI, nunca vuelve a mostrarse), ID de usuario, punto de venta, terminal Point opcional y modo prueba/producción. Podés eliminar el token con confirmación.

> **Importante:** Antes de facturar o cobrar en vivo, probá tus credenciales reales en **Homologación ARCA**, **sandbox de Mercado Pago** y una **transferencia mínima real** desde una billetera digital sobre tu CBU/CVU. Si trasladás la base a otra PC o usuario de Windows, volvé a cargar tu clave privada ARCA y token de Mercado Pago (DPAPI está vinculado al usuario de Windows).

---

## 8. Actualizaciones automáticas

Pulsá **Buscar actualizaciones** desde el menú de usuario. Si hay una versión nueva firmada con **minisign** en GitHub Releases, podés instalarla desde la app con checkpoint limpio de la base de datos.
