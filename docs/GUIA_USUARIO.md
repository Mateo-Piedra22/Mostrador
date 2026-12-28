# Guía de Usuario — Mostrador (ArgenPOS Lite Local)

Manual práctico para dueños, encargados y cajeros.

---

## 1. Instalación y primeros pasos

1. Descargá `Mostrador_<versión>_x64-setup.exe` desde [GitHub Releases](https://github.com/Mateo-Piedra22/Mostrador/releases/latest).
2. Ejecutalo e instalá en modo usuario actual (no requiere permisos de administrador).
3. Al iniciar por primera vez:
   - Tu base de datos se crea automáticamente en **`%LOCALAPPDATA%\Mostrador\mostrador.sqlite`**.
   - El sistema queda protegido contra cortes de luz gracias a SQLite **WAL**.
4. Entrá a **Fundación** para:
   - Elegir el **perfil de tu rubro** (*General, Kiosco, Almacén/Fiambrería, Indumentaria, Ferretería, Dietética/Farmacia o Electrónica*) o activar módulos manualmente.
   - Si venís del prototipo anterior, importar tu archivo **`mostrador.json`** (versiones v1–v7).

---

## 2. Usuarios, roles y seguridad

Desde **Seguridad y Roles**:
- Podés crear **roles personalizados** combinando 25 permisos granulares (*vender, aplicar descuentos, cambiar precios, anular, ver costos, ver efectivo esperado, etc.*).
- Cargá los usuarios (Admin, Supervisor, Cajeros) con su **PIN**.
- Si un cajero necesita hacer una acción restringida (ej.: anular o devolver), puede pedir el **PIN de un supervisor** en el momento sin cerrar su sesión.

---

## 3. Catálogo, precios, balanzas y compras

### Catálogo y Precios
- Creá categorías, listas de precios (Minorista, Mayorista, Gremio) y productos con sus alícuotas de IVA (`0%`, `2,5%`, `5%`, `10,5%`, `21%`, `27%`).
- Pulsá **Editar** en cualquier producto para cargar **múltiples códigos de barras** (incluyendo bulto/caja), **ajustar stock con motivo** y consultar el **kardex** completo.
- En **Aumento masivo**, definí porcentaje y redondeo (ej. `$10`), revisá la **vista previa** y aplicá con motivo obligatorio: todo queda registrado en el historial de precios.
- En **Balanzas y Promos**, configurá los prefijos EAN-13 (`20–29`), cantidad de dígitos del código/PLU y si la etiqueta codifica **peso** o **importe**.

### Compras y Proveedores
- Registrá proveedores (con validación opcional de **CUIT Módulo 11**).
- Cargá **compras multi-ítem** ("Agregar renglón"): actualiza stock, kardex y costos de reposición de forma atómica. Podés pagarla de la caja abierta o imputarla a la cuenta corriente del proveedor.

---

## 4. Operación diaria en mostrador

1. **Caja y Arqueo**: abrí el turno ingresando el **fondo inicial**.
2. **Vender (POS)**:
   - Escaneá cualquier código de barras con lector **USB HID** (no hace falta hacer clic en el buscador): resuelve automáticamente balanzas EAN-13, bultos y SKU.
   - Podés poner tickets **en espera** para atender a otro cliente y retomarlos después.
   - Cobrá con **un solo medio o pagos N-mixtos** (ej.: efectivo + transferencia + tarjeta) y el sistema calcula el vuelto exacto.
3. **Presupuestos**: guardá el carrito como presupuesto con días de validez y convertilo a venta cuando el cliente confirme.
4. **Ventas y Devol.**: consultá tickets emitidos, procesá **devoluciones parciales o totales** (prorratea descuentos e IVA automáticamente y repone stock si corresponde).
5. **Cierre de caja**: contá los **billetes ARS** por denominación, revisá el arqueo (o cierre ciego según permiso) y cerrá el turno generando el snapshot inmutable.

---

## 5. Impresión térmica y etiquetas

Desde **Impresión y Etiq.**:
- Elegí el modo de salida: **Navegador/Sistema**, **Red TCP RAW (puerto 9100)** o **Windows Print Spooler**.
- Seleccioná ancho **`58 mm`** (32 cols) o **`80 mm`** (48 cols), activá corte automático y apertura de cajón `ESC p`.
- Usá **Probar ticket** y **Abrir cajón** para confirmar que la impresora responde.
- En **Generador de etiquetas**, elegí **EAN-13** o **Code 128B**, cantidad de copias e imprimí la plancha.

---

## 6. Reportes P&L y respaldos

Desde **Reportes P&L**:
- Filtrá por rango de fechas para ver **Ventas netas − CMV neto − Gastos operativos = Resultado neto**, desglose por medio de pago, **ranking ABC**, valorización de inventario y alertas de stock mínimo o lotes por vencer.
- Configurá la frecuencia y retención de **respaldos comprimidos `.sqlite.gz`** y creá copias manuales en cualquier momento.

---

## 7. ARCA (ex-AFIP) y cobros digitales

Desde **ARCA y Cobros**:
- Empezá siempre en ambiente **Homologación (Testing)** para probar la cola outbox offline (`cola_arca`), la emisión de Factura/Nota de Crédito A, B o C y la generación del **QR fiscal oficial**.
- Para **Producción**, cargá tu certificado `.crt`/`.pem` y clave privada `.key` desde esa misma pantalla (se resguardan fuera del repositorio en `%LOCALAPPDATA%\Mostrador\certificados\`).
- En **QR y Mercado Pago**, configurá tu alias/CBU/CVU para generar payloads **QR interoperables EMVCo** (Transferencia 3.0) y los datos de tu punto de venta.

---

## 8. Actualizaciones automáticas

Pulsá **Buscar actualizaciones** en la barra superior. Si existe una nueva versión firmada en GitHub Releases, aparece un banner para instalarla con verificación criptográfica **minisign** y checkpoint seguro de la base de datos.
