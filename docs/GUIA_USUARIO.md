# Guía de Usuario — Mostrador (ArgenPOS Lite Local)

Manual práctico y honesto para dueños, encargados y cajeros en la versión **`v0.4.0`** *(con notas claras de funciones en evolución para Fases 7–10)*.

---

## 1. Instalación y primeros pasos

1. Descargá `Mostrador_<versión>_x64-setup.exe` desde [GitHub Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutalo e instalá en modo usuario actual (no requiere permisos de administrador).
3. Al iniciar por primera vez:
   - Tu base de datos se crea automáticamente en **`%LOCALAPPDATA%\Mostrador\mostrador.sqlite`** (fuera de OneDrive).
   - El sistema queda protegido contra cortes de luz gracias a SQLite **WAL**.
4. Entrá a **Fundación** *(en Fase 7 se renombra a **Configuración** y la app abrirá directo en POS)* para:
   - Elegir el **perfil de tu rubro** (*General, Kiosco, Almacén/Fiambrería, Indumentaria, Ferretería, Dietética/Farmacia o Electrónica*) o ajustar los módulos. *(Nota: hoy los 8 flags se guardan en la base, pero su efecto dinámico en pantallas y reglas de venta se conecta en Fases 7–8.)*
   - Si venís del prototipo anterior, importar tu archivo **`mostrador.json`** (versiones v1–v7).

---

## 2. Usuarios, roles y seguridad

Desde **Seguridad y Roles**:
- Podés crear **roles personalizados** combinando 25 permisos granulares (*vender, aplicar descuentos, cambiar precios, anular, ver costos, ver efectivo esperado, etc.*).
- Cargá los usuarios (Admin, Supervisor, Cajeros) con su **PIN**.
- Si un cajero necesita realizar una acción restringida, la app cuenta con el flujo de **PIN de supervisor** *(actualmente en proceso de endurecimiento para integrarlo directamente en POS/Ventas/Caja en Fases 7–8)*.

---

## 3. Catálogo, precios, balanzas y compras

### Catálogo y Precios
- Creá categorías, listas de precios y productos con sus alícuotas de IVA (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`).
- Pulsá **Editar** en cualquier producto para cargar **múltiples códigos de barras** (incluyendo bulto/caja), **ajustar stock con motivo** y consultar el **kardex**. *(Importante: los editores dedicados de variantes, lotes/vencimientos, combos y unidades llegan en Fase 7; evitá sobrescribir productos que tengan esos campos extra cargados hasta entonces.)*
- En **Aumento masivo**, definí porcentaje y redondeo, revisá la **vista previa** y aplicá con motivo obligatorio: todo queda registrado en el historial de precios.
- En **Balanzas y Promos**, configurá los prefijos EAN-13 (`20–29`), cantidad de dígitos del código/PLU y si la etiqueta codifica **peso** o **importe**.

### Compras y Proveedores
- Registrá proveedores (con validación opcional de **CUIT Módulo 11**).
- Cargá **compras multi-ítem** ("Agregar renglón"): actualiza stock, kardex y costos de reposición. Podés pagarla de la caja abierta o imputarla a la cuenta corriente del proveedor.

---

## 4. Operación diaria en mostrador

1. **Caja y Arqueo**: abrí el turno ingresando el **fondo inicial**.
2. **Vender (POS)**:
   - Escaneá códigos de barras con lector **USB HID**: resuelve balanzas EAN-13, bultos y SKU. *(Tip actual: esperá un instante entre escaneos consecutivos y evitá teclear rápido en el buscador; en Fase 7 se añade cola serial, guard de inputs, `Tab` y beep sonoro.)*
   - Podés poner tickets **en espera** para atender a otro cliente y retomarlos después.
   - Cobrá con **un solo medio o pagos N-mixtos** y consultá el vuelto en la confirmación. *(Atajos `F1–F12`, `+/-`, categorías y vuelto en vivo llegan en Fase 7.)*
3. **Presupuestos**: guardá el carrito como presupuesto con días de validez y convertilo a venta cuando el cliente confirme.
4. **Ventas y Devol.**: consultá tickets emitidos, anulá ventas sin devoluciones previas o procesá devoluciones con reposición de stock. *(En `v0.4.0` cada línea marcada devuelve su cantidad restante completa; el input de cantidad parcial y la reimpresión de ticket llegan en Fases 7–8.)*
5. **Cierre de caja**: contá los **billetes ARS** por denominación antes de confirmar el cierre del turno.

---

## 5. Impresión térmica y etiquetas

Desde **Impresión y Etiq.**:
- Modos configurables: **Navegador/Sistema**, **Red TCP RAW (puerto 9100)** o **Windows Print Spooler** *(en `v0.4.0` el envío RAW funciona directamente por **TCP 9100**; para impresoras USB locales en Windows sin recurso compartido el soporte nativo `winspool.drv` se entrega en Fase 8)*.
- Seleccioná ancho **`58 mm`** (32 cols) o **`80 mm`** (48 cols), corte automático y apertura de cajón `ESC p`.
- Usá **Probar ticket** y **Abrir cajón** para verificar conectividad.
- En **Generador de etiquetas**, ingresá código **EAN-13** o **Code 128B**, título, precio y cantidad de copias. *(El selector por lote desde productos reales del catálogo y las reglas `@page` de impresión llegan en Fases 7–8.)*

---

## 6. Reportes P&L y respaldos

Desde **Reportes P&L**:
- Filtrá por rango de fechas para consultar **Ventas netas − CMV neto − Gastos operativos = Resultado neto**, desglose por medio de pago, **ranking ABC**, valorización de inventario y conteo de alertas de stock mínimo o lotes por vencer.
- Podés crear **respaldos manuales comprimidos `.sqlite.gz`** en cualquier momento desde esta pantalla. *(El programador automático en segundo plano y la restauración verificada desde la interfaz llegan en Fase 8.)*

---

## 7. ARCA (ex-AFIP) y cobros digitales

> **Aviso importante (`v0.4.0` + Fase 6):**
> - **ARCA / AFIP:** el procesamiento actual es únicamente una **simulación local de homologación** para probar el esquema y la cola outbox offline (`cola_arca`). **La emisión fiscal en Producción está bloqueada por seguridad** hasta implementar la firma CMS/PKCS#7 y comunicación real WSAA/WSFEv1 (RG 5616 / RG 5614) en **Fase 10**.
> - **QR interoperable y Mercado Pago:** el payload QR EMVCo es preliminar (pendiente ajuste COELSA/CUIT/CBU-CVU) y la sección Mercado Pago guarda solo configuración estática (sin cobro real ni webhooks hasta **Fase 10**).

Los certificados `.crt`/`.pem` y clave `.key` que cargues se resguardan fuera del repositorio en `%LOCALAPPDATA%\Mostrador\certificados\`.

---

## 8. Actualizaciones automáticas

Pulsá **Buscar actualizaciones** en la barra superior. Si existe una nueva versión firmada en GitHub Releases, aparece un banner para instalarla con verificación criptográfica **minisign** y checkpoint seguro de la base de datos.
