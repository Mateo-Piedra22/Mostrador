# Guía de Usuario — Mostrador (ArgenPOS Lite Local)

Manual práctico paso a paso en español (`es-AR`) para dueños, encargados y cajeros.

---

## 1. Instalación y primeros pasos

1. Descargá `Mostrador_<versión>_x64-setup.exe` desde [GitHub Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutalo e instalá en modo usuario actual (no requiere permisos de administrador).
3. Al iniciar por primera vez:
   - Tu base de datos se crea en **`%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db`** (fuera de OneDrive).
   - Los respaldos se guardan en **`%LOCALAPPDATA%\Mostrador\Mostrador\data\respaldos\`**.
   - El **asistente inicial guiado** (3 pasos) permite elegir rubro, nombre y dirección del comercio y ancho de comprobante (no configura el tema), o saltarlo con **Completar después**; al finalizar muestra el aviso *«Todo listo para empezar a vender»* y abre directo en **Vender (POS)**. Después podés cambiar tema (Papel/Obsidiana), paleta (**Predeterminada**, **Lino** o **ArgenPOS Esmeralda**), densidad y **tamaño de texto** (**Normal**, **Grande** o **XL**) desde el menú de usuario. El logo se adapta automáticamente al tema y la paleta activa.
4. En la cabecera superior (topbar) tenés:
   - **Campana de alertas** con contador numérico (hacé clic para ver avisos de turno de día anterior, stock bajo/sin stock, lotes por vencer, respaldos atrasados, errores ARCA, vencimiento de certificado o actualización disponible — sin franjas molestas sobre el POS).
   - Botón **Escáner** (emparejar celular por QR o calibrar pistola USB).
   - Botón **Buscar… (`Ctrl+K`)** para saltar rápidamente a productos, clientes, tickets o vistas.

---

## 2. Usuarios, roles y seguridad

Desde **Configuración → Usuarios y Permisos**:
- Creá **roles personalizados** combinando 25 permisos granulares (*vender, aplicar descuentos, cambiar precios, anular, ver costos, ver efectivo esperado, administrar configuración, auditoría, respaldos, etc.*).
- Cargá usuarios y editálos en el panel lateral (**`Drawer`**). Su **PIN** se protege con Argon2id.
- Cuando un cajero necesita hacer un descuento o cambio de precio restringido, aparece la **autorización de supervisor** (token de un solo uso; un token de descuento **no** habilita cambiar precios).
- Varios intentos fallidos en el modal de supervisor se aíslan por cajero/supervisor y **no bloquean** la cuenta principal del Administrador.
- **Privacidad (Ley 25.326):** exportar datos personales requiere `audit.view` y anonimizar clientes requiere `config.manage` (no disponibles para el rol `cajero`).

---

## 3. Catálogo, precios, balanzas, imágenes y compras

### Catálogo (`Productos`)
- La tabla virtualizada aparece arriba con botón **`+ Nuevo producto`** y **`Editar`**, que abren un **`Drawer` amplio** dividido en pestañas: *General*, *Precios y stock*, *Variantes y códigos*, *Lotes y combos* e *Imagen*.
- Incluye todos los campos clave: marca, variante, ubicación, proveedor, unidad, favorito, stock mínimo/objetivo, controla stock y componentes de combo (sin editar JSON crudo).
- **Imágenes locales en WebP** (PNG/JPEG/WebP hasta `10 MB`, sin metadatos EXIF/GPS), **SKU automático** (5 modos) y alícuotas de IVA (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`).
- **Aumento masivo:** elegí categoría o proveedor real, previsualizá el impacto y confirmá antes de aplicar.
- **Importación/Exportación CSV (`es-AR`):** UTF-8 con BOM y `;` (compatible con Excel), límite `15 MB`, sobrescritura desactivada por defecto y confirmación explícita si actualizás productos existentes.

### Compras y Proveedores
- En **Compras**, la pestaña **Proveedores** permite crear/editar en un **`Drawer`** (validando CUIT Módulo 11 y email) y abrir **Ver cta. cte.** en un `Drawer` lateral.
- Al cargar una nueva compra, el buscador de productos consulta el servidor dinámicamente (**sin tope fijo de 200 artículos**) y también acepta lecturas de pistola USB (incluyendo lote/vencimiento GS1-128).

---

## 4. Operación diaria en mostrador (`Vender`)

1. **Caja:** abrí el turno con el fondo inicial. Si quedó un turno abierto del día anterior, la campana de alertas te muestra el botón **Ir a Caja**.
2. **Tarjetas de producto compactas:** todas tienen altura uniforme con borde izquierdo semántico (**verde** disponible, **ámbar** stock bajo, **rojo** sin stock) y el indicador `Bajo` / `Sin stock` / `Tope N` ubicado junto al precio.
3. **Filtros colapsables:** al pulsar **Filtros** en escritorio, el panel flota sobre la grilla para no mover **`Confirmar venta (F12)`**.
4. **En el ticket:**
   - Botones **`Nota`** (con punto indicador si tiene texto), **`Vaciar`** (pide confirmación), **`Espera`** y **`Presup.`**.
   - Controles **`−`** / **input editable** / **`+`** respetando el **paso real del producto** (por ejemplo `0,25 kg` en fiambrería/balanza).
   - Al cambiar la **lista de precios**, todos los importes y el total se recalculan en vivo.
   - Si el descuento supera `100%` o es inválido, ves un error claro junto al campo.
   - En pagos mixtos, el sistema indica **Falta asignar** o **Excede el total** y bloquea cobrar hasta cuadrar exacto.
   - En **Transferencias 3.0**, **Mercado Pago QR** o **Point**, cuando el pago se aprueba se completa la referencia y el foco vuelve a **`Confirmar venta (F12)`**.
   - En celular/pantalla chica (`390×844`), usá las pestañas **`Catálogo` / `Ticket (N)`** y la barra inferior fija **`Ver ticket / Cobrar`**.
5. **Presupuestos:** usá **`+ Nuevo presupuesto`** para armar uno en el POS, **`Ver`** para inspeccionar todos sus ítems reales en un `Drawer` lateral, **`Imprimir`** para sacar el comprobante `X` con productos, IVA y descuento reales (o **`Cargar en POS`**). También se gestionan presupuestos `cerrados`.
6. **Ventas:** **`Ver`** abre un `Drawer` amplio con pagos, devoluciones, estado fiscal, **`Ver QR`** (en modal con `Escape`), **`Reimprimir`** (`58 mm` / `80 mm` / `A4` con footer siempre visible) y **`Ticket de cambio`** sin precios.
7. **Cierre de caja:** contá los **billetes ARS** y emití el **Reporte Z** (muestra cajero real, cantidad de pagos por medio y devoluciones en efectivo).

---

## 5. Pistola scanner USB HID v2 y calibración

1. Abrí el botón **Escáner** en la topbar → pestaña **`Pistola USB / Calibrar`**.
2. Configurá:
   - **Prefijo / Sufijo** (si tu lectora los envía) y **terminador** (`Enter`, `Tab` o ambos).
   - **Tolerancia (ms)** entre caracteres de ráfaga (USB rápido vs Bluetooth).
   - **Mapa US ASCII** (`ev.code`): activalo si usás Windows `es-AR` y la pistola en layout US corrompe `-`, `/`, `_`, `:` o `=`.
   - **Sonido**: tonos diferenciados (`ok`, `warn` stock bajo, `error`).
3. Escaneá un código dentro del recuadro de prueba para ver valor crudo, mapeado, velocidad ms/char y prefijo/sufijo detectados.
4. La cola interna FIFO evita perder productos al escanear muy rápido y limpia automáticamente el buscador del POS para no vaciar la grilla.
5. **Códigos soportados:** EAN-13, balanzas `20–29`, Code 128, **GS1-128** (GTIN + lote + vencimiento), QR fiscal ARCA y QR internos **`MST-PRES:<id>`** (carga presupuesto) / **`MST-VTA:<id>`** (abre ticket).

---

## 6. Escáner Móvil por QR (celular como lector inalámbrico)

Apagado por defecto: solo abre puertos en tu red local cuando lo encendés.

1. Abrí **Escáner** en la topbar → pestaña **`Celular por QR`**.
2. Elegí tu placa de red **Wi-Fi / Ethernet privada**, el **modo** (*Venta POS*, *Consulta de precio*, *Conteo rápido* o *Alta de catálogo*) y pulsá **Iniciar servidor**.
3. Tenés **dos vías**:
   - **Vía A — HTTPS (`48731`, recomendada para cámara en vivo):**
     - Escaneá el QR Vía A con el celular.
     - La primera vez, instalá el certificado local desde la misma pantalla:
       - **Android:** descargá **`/cert.crt`** → *Ajustes → Seguridad → Instalar certificado → Certificado de CA*.
       - **iOS (iPhone/iPad):** descargá **`/mostrador-ca.mobileconfig`** → *Ajustes → Perfil descargado → Instalar* y luego activá la confianza en *Ajustes → General → Información → Configuración de confianza de certificados*.
     - **Aprobación segura:** en el escritorio aparece el dispositivo con un **código SAS de 4 dígitos**. Verificá que coincida con el celular y pulsá **Aprobar** (o **Revocar** en cualquier momento).
   - **Vía B — Bootstrap/redirección HTTP (`48732`):**
     - Si el celular no acepta el certificado local, escaneá el QR Vía B: el puerto HTTP solo muestra la huella SHA-256 visible y redirige a la sesión HTTPS; no expone API, CA ni captura de códigos sin autenticación. *(Usar únicamente en red Wi-Fi privada de confianza.)*
4. **Conteo rápido:** los escaneos quedan como borradores idempotentes sin tocar el stock real; revisalos y pulsá **Aplicar conteos** (requiere `catalog.edit`) o **Descartar**.
5. **Si el celular no conecta (Firewall de Windows):** dentro del modal tenés el comando PowerShell para habilitar únicamente el perfil **`Private`** (puertos `48731` y `48732`). Mostrador nunca pide permisos de administrador automáticamente.

---

## 7. Reportes P&L, impresión térmica y respaldos

- **Reportes:** Ventas netas − CMV neto *(excluye mercadería devuelta sin reposición)* − Gastos operativos = Resultado neto; barras horizontales responsivas y tabla con nombres legibles (`Efectivo`, `QR / Billetera`).
- **Impresión:** un único formulario compartido en *Configuración* y *Etiquetas* (Navegador/PDF, Red TCP 9100 o Windows RAW `winspool.drv`). Hacé siempre una prueba física con **Probar ticket** y **Abrir cajón** antes de abrir el local.
- **Respaldos:** configuración unificada (`1..720 h`, `1..200 copias`, gzip e imágenes `.imagenes.zip`). En **Configuración → Avanzado** podés exportar el diagnóstico JSON sin secretos.

---

## 8. ARCA (ex-AFIP) y cobros digitales

Desde **Facturación** (también embebido en **Configuración → Cobros y Facturación**):
- **Comprobantes pendientes:** cola offline con backoff (`1m`–`6h`), `Reintentar`, `Ver QR` y `Procesar pendientes` (no congela el POS porque corre fuera del lock de base de datos).
- **Regímenes vigentes:** `CondicionIVAReceptorId` (**RG 5616**), **Transparencia Fiscal** (**RG 5614 / Ley 27.743**: IVA contenido + *Otros Impuestos Nacionales Indirectos*) y tope **$10.000.000** para Consumidor Final sin DNI/CUIT (**RG 5700/2025**).
- **Certificados y Mercado Pago:** clave `.key` ARCA y Access Token de Mercado Pago se cifran con **DPAPI `CurrentUser`** en Windows (atados a tu usuario de Windows: si mudás la base a otra PC, volvé a cargarlos).
- **Validaciones recomendadas antes de operar en vivo:** emitir un comprobante real en **Homologación ARCA**, cobrar y cancelar en **sandbox de Mercado Pago** y probar una transferencia mínima real con una billetera digital sobre tu **CBU/CVU**.

---

## 9. Solución de problemas frecuentes

| Problema | Qué revisar |
| --- | --- |
| **Error ARCA `10246` (RG 5616)** | Verificá la condición frente al IVA del receptor (cliente) y actualizá tu configuración fiscal; no se admite un valor desconocido. |
| **Tope `$10.000.000` en Consumidor Final (RG 5700)** | Cargá un cliente con DNI (7–8 dígitos) o CUIT (11 dígitos Módulo 11) antes de emitir factura. |
| **No aparece `Ver QR` / dice *"QR fiscal no disponible"*** | El comprobante aún no fue emitido con CAE y matriz QR oficial por ARCA. Revisá *Comprobantes pendientes*. |
| **El celular no abre el QR Vía A** | Verificá que ambos estén en la misma Wi-Fi privada, probá el comando Firewall (`Private`) o usá temporalmente la **Vía B**. |
| **Pistola USB escribe símbolos raros (`'`, `´`, `Ñ`)** | Activá **Mapa US ASCII** en *Escáner → Pistola USB / Calibrar*. |
| **Ticket USB no imprime o demora** | Revisá que la impresora esté *En línea* en Windows, confirmá el nombre exacto en *Impresora y Cajón* y probá *Probar ticket*. |
| **Un usuario olvidó su PIN** | Ingresá con una cuenta **Administrador**, abrí *Configuración → Usuarios y Permisos* y reasignale un nuevo PIN desde su `Drawer`. |
| **Dónde están mis datos para respaldo manual** | `%LOCALAPPDATA%\Mostrador\Mostrador\data\mostrador.db` y la subcarpeta `respaldos\`. |

---

## 10. Atajos de teclado principales

Tabla única definida en `src/lib/atajos.ts` y mostrada en pantalla con `?`.

| Atajo | Acción |
| --- | --- |
| `Ctrl+K` | Abrir paleta de búsqueda y navegación |
| `Ctrl+L` | Bloquear pantalla y pedir PIN |
| `?` | Abrir esta guía de atajos |
| `Escape` | Cerrar paleta, diálogo o menú activo |
| `F2` | Enfocar buscador de productos en Vender |
| `F4` | Seleccionar cliente en Vender |
| `F6` | Dejar ticket en espera |
| `F8` | Enfocar descuento global en Vender |
| `F9` | Guardar como presupuesto |
| `F10` | Reimprimir último comprobante |
| `F12` | Cobrar venta actual |

Los atajos se pausan mientras haya un diálogo abierto: `Ctrl+K` solo permite cerrar la paleta cuando es el diálogo superior y nunca se abre sobre la pantalla de bloqueo.
