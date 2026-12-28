/**
 * Aritmética monetaria, cuantitativa y fiscal exacta (paridad 1:1 con `src-tauri/src/core/dinero.rs`).
 *
 * Todas las cifras se operan en enteros `bigint` o `number` seguro (centavos, milésimas y puntos base).
 */

export const MAX_PESOS_ENTEROS = 99_999_999_999;
export const MAX_CENTAVOS = MAX_PESOS_ENTEROS * 100;
export const MAX_CANTIDAD_ENTERA = 1_000_000;

const PREFIJOS_MONEDA = ["ARS", "USD", "EUR", "US$", "$", "€"] as const;

function soloDigitosAscii(texto: string): boolean {
  return texto.length > 0 && /^[0-9]+$/.test(texto);
}

function milesConPuntosValido(texto: string): boolean {
  if (!texto || texto.startsWith(".") || texto.endsWith(".")) return false;
  const partes = texto.split(".");
  return partes.every((parte, idx) => {
    if (!soloDigitosAscii(parte)) return false;
    return idx === 0 ? parte.length >= 1 && parte.length <= 3 : parte.length === 3;
  });
}

function quitarSimbolosMoneda(raw: string): string {
  let s = raw.trim();
  for (const prefijo of PREFIJOS_MONEDA) {
    if (s.startsWith(prefijo)) {
      s = s.slice(prefijo.length).trimStart();
      break;
    }
  }
  return s;
}

/** Parsea un importe en formato rioplatense (`es-AR`) a centavos enteros. */
export function parsearCentavosEs(entrada: string): number | null {
  const texto = quitarSimbolosMoneda(entrada);
  if (!texto || texto.startsWith("-")) return null;

  let parteEntera = "";
  let parteFrac = "";

  const idxComa = texto.indexOf(",");
  const idxPunto = texto.indexOf(".");

  if (idxComa !== -1) {
    const izq = texto.slice(0, idxComa);
    const der = texto.slice(idxComa + 1);
    if (der.includes(",") || der.includes(".")) return null;
    if (izq.includes(".")) {
      if (!milesConPuntosValido(izq)) return null;
      parteEntera = izq.replaceAll(".", "");
    } else {
      parteEntera = izq;
    }
    parteFrac = der;
  } else if (idxPunto !== -1) {
    const izq = texto.slice(0, idxPunto);
    const der = texto.slice(idxPunto + 1);
    if (der.includes(".")) {
      if (!milesConPuntosValido(texto)) return null;
      parteEntera = texto.replaceAll(".", "");
    } else if (der.length <= 2) {
      parteEntera = izq;
      parteFrac = der;
    } else if (
      der.length === 3 &&
      izq.length >= 1 &&
      izq.length <= 3 &&
      soloDigitosAscii(izq) &&
      soloDigitosAscii(der)
    ) {
      parteEntera = `${izq}${der}`;
    } else {
      return null;
    }
  } else {
    parteEntera = texto;
  }

  const entNorm = parteEntera.length === 0 && parteFrac.length > 0 ? "0" : parteEntera;
  if (!soloDigitosAscii(entNorm)) return null;
  if (parteFrac.length > 0 && (parteFrac.length > 2 || !soloDigitosAscii(parteFrac))) {
    return null;
  }

  const pesos = Number(entNorm);
  if (!Number.isSafeInteger(pesos) || pesos > MAX_PESOS_ENTEROS) return null;

  const frac =
    parteFrac.length === 0
      ? 0
      : parteFrac.length === 1
        ? Number(parteFrac) * 10
        : Number(parteFrac);

  return pesos * 100 + frac;
}

/**
 * Parsea una cantidad (hasta 3 decimales) a milésimas enteras sin ambigüedad `1.000`.
 * Paridad exacta con `core::dinero::parsear_milesimas`.
 */
export function parsearMilesimas(entrada: string, permitirCero = false): number | null {
  const texto = entrada.trim();
  if (!texto || texto.startsWith("-")) return null;

  let parteEntera = "";
  let parteFrac = "";

  const idxComa = texto.indexOf(",");
  const idxPunto = texto.indexOf(".");

  if (idxComa !== -1) {
    const izq = texto.slice(0, idxComa);
    const der = texto.slice(idxComa + 1);
    if (der.includes(",") || der.includes(".")) return null;
    if (izq.includes(".")) {
      if (!milesConPuntosValido(izq)) return null;
      parteEntera = izq.replaceAll(".", "");
    } else {
      parteEntera = izq;
    }
    parteFrac = der;
  } else if (idxPunto !== -1) {
    const izq = texto.slice(0, idxPunto);
    const der = texto.slice(idxPunto + 1);
    if (der.includes(".")) {
      if (!milesConPuntosValido(texto)) return null;
      parteEntera = texto.replaceAll(".", "");
    } else if (der.length <= 3) {
      parteEntera = izq;
      parteFrac = der;
    } else {
      return null;
    }
  } else {
    parteEntera = texto;
  }

  const entNorm = parteEntera.length === 0 && parteFrac.length > 0 ? "0" : parteEntera;
  if (!soloDigitosAscii(entNorm)) return null;
  if (parteFrac.length > 0 && (parteFrac.length > 3 || !soloDigitosAscii(parteFrac))) {
    return null;
  }

  const entero = Number(entNorm);
  if (!Number.isSafeInteger(entero) || entero > MAX_CANTIDAD_ENTERA) return null;

  const frac =
    parteFrac.length === 0
      ? 0
      : parteFrac.length === 1
        ? Number(parteFrac) * 100
        : parteFrac.length === 2
          ? Number(parteFrac) * 10
          : Number(parteFrac);

  const total = entero * 1000 + frac;
  if (!permitirCero && total === 0) return null;
  return total;
}

/**
 * Parsea una cantidad opcionalmente con signo (p. ej. ajuste de stock `+5` o `-1,5`) a milésimas.
 */
export function parsearMilesimasConSigno(entrada: string): number | null {
  const texto = entrada.trim();
  if (!texto) return null;
  if (texto.startsWith("-")) {
    const mag = parsearMilesimas(texto.slice(1), true);
    return mag === null ? null : mag === 0 ? 0 : -mag;
  }
  if (texto.startsWith("+")) {
    return parsearMilesimas(texto.slice(1), true);
  }
  return parsearMilesimas(texto, true);
}

/**
 * Parsea un porcentaje en texto (hasta 2 decimales, admite signo opcional) a basis points (`10,5` → `1050`).
 */
export function parsearBpsEs(entrada: string, permitirNegativo = false): number | null {
  let texto = entrada.trim().replace(/%$/, "").trim();
  if (!texto) return null;
  let negativo = false;
  if (texto.startsWith("-")) {
    if (!permitirNegativo) return null;
    negativo = true;
    texto = texto.slice(1).trim();
  } else if (texto.startsWith("+")) {
    texto = texto.slice(1).trim();
  }
  const normalizado = texto.replace(",", ".");
  if (!/^[0-9]*(\.[0-9]{1,2})?$/.test(normalizado) || normalizado === ".") return null;
  const [entRaw = "0", fracRaw = ""] = normalizado.split(".");
  const ent = entRaw === "" ? 0 : Number(entRaw);
  if (!Number.isSafeInteger(ent) || ent > 1_000) return null;
  const frac = fracRaw.padEnd(2, "0");
  const bps = ent * 100 + Number(frac);
  return negativo && bps > 0 ? -bps : bps;
}

/** Parsea un entero no negativo estricto (opcionalmente acotado). */
export function parsearEnteroNoNegativo(entrada: string, max = Number.MAX_SAFE_INTEGER): number | null {
  const texto = entrada.trim();
  if (!soloDigitosAscii(texto)) return null;
  const val = Number(texto);
  if (!Number.isSafeInteger(val) || val > max) return null;
  return val;
}

/** Formatea centavos en estilo rioplatense (`$1.245.000,50`, `-$450,00`). */
export function formatearCentavosEs(centavos: number, simbolo = "$"): string {
  const enteroSeguro = Math.trunc(centavos);
  const negativo = enteroSeguro < 0;
  const mag = BigInt(enteroSeguro) * (negativo ? -1n : 1n);
  const pesos = mag / 100n;
  const frac = mag % 100n;
  const digitos = pesos.toString();
  let salida = negativo ? `-${simbolo}` : simbolo;
  for (let i = 0; i < digitos.length; i += 1) {
    if (i > 0 && (digitos.length - i) % 3 === 0) {
      salida += ".";
    }
    salida += digitos[i];
  }
  return `${salida},${frac.toString().padStart(2, "0")}`;
}

/** Convierte centavos enteros a cadena editable sin separador de miles (`245050` → `"2450,50"`). */
export function formatearCentavosParaInput(centavos: number): string {
  const enteroSeguro = Math.trunc(centavos);
  const negativo = enteroSeguro < 0;
  const mag = BigInt(enteroSeguro) * (negativo ? -1n : 1n);
  const pesos = mag / 100n;
  const frac = mag % 100n;
  return `${negativo ? "-" : ""}${pesos.toString()},${frac.toString().padStart(2, "0")}`;
}

/** Formatea milésimas quitando ceros decimales sobrantes (`1500` → `"1,5"`). */
export function formatearMilesimasEs(milesimas: number): string {
  const enteroSeguro = Math.trunc(milesimas);
  const negativo = enteroSeguro < 0;
  const mag = BigInt(enteroSeguro) * (negativo ? -1n : 1n);
  const entero = mag / 1000n;
  const frac = mag % 1000n;
  const signo = negativo ? "-" : "";
  if (frac === 0n) return `${signo}${entero.toString()}`;
  const recortado = frac.toString().padStart(3, "0").replace(/0+$/, "");
  return `${signo}${entero.toString()},${recortado}`;
}

/** Formatea basis points en estilo `es-AR` (`1050` → `"10,5%"`, `-534` → `"-5,3%"`). */
export function formatearBpsEs(bps: number, decimales = 1): string {
  const seguro = Math.trunc(bps);
  const negativo = seguro < 0;
  const mag = BigInt(seguro) * (negativo ? -1n : 1n);
  const entero = mag / 100n;
  const resto = mag % 100n;
  const signo = negativo ? "-" : "";
  if (decimales <= 0) {
    const red = (mag + 50n) / 100n;
    return `${signo}${red.toString()}%`;
  }
  if (decimales === 1) {
    const dec = (resto + 5n) / 10n;
    if (dec === 10n) {
      return `${signo}${(entero + 1n).toString()},0%`;
    }
    return `${signo}${entero.toString()},${dec.toString()}%`;
  }
  return `${signo}${entero.toString()},${resto.toString().padStart(2, "0")}%`;
}

/** Formatea enteros con separadores de miles `es-AR` (`1284` → `"1.284"`). */
export function formatearEnteroEs(valor: number): string {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(Math.trunc(valor));
}

/** Formatea tamaño de archivo en KB/MB legible en `es-AR` sin `toFixed`. */
export function formatearTamanoBytesEs(bytes: number): string {
  const b = Math.max(0, Math.trunc(bytes));
  if (b < 1024) return `${formatearEnteroEs(b)} B`;
  const kb10 = (BigInt(b) * 10n + 512n) / 1024n;
  if (kb10 < 10240n) {
    return `${(kb10 / 10n).toString()},${(kb10 % 10n).toString()} KB`;
  }
  const mb10 = (BigInt(b) * 10n + 524_288n) / 1_048_576n;
  return `${(mb10 / 10n).toString()},${(mb10 % 10n).toString()} MB`;
}

const pluralReglaEs = new Intl.PluralRules("es-AR");

/** Devuelve singular o plural correcto en español (`1 ticket` / `2 tickets`). */
export function pluralEs(cantidad: number, singular: string, plural: string): string {
  return pluralReglaEs.select(cantidad) === "one" ? singular : plural;
}

/** Aplica un porcentaje en basis points con redondeo *half-up* exacto en `bigint`. */
export function aplicarBpsHalfUp(monto: number, bps: number): number {
  const m = Math.trunc(monto);
  const b = Math.trunc(bps);
  if (m === 0 || b === 0) return 0;
  const negativo = (m < 0) !== (b < 0);
  const num = BigInt(Math.abs(m)) * BigInt(Math.abs(b));
  const res = (num + 5_000n) / 10_000n;
  const val = Number(res);
  return negativo && val !== 0 ? -val : val;
}

/** Calcula el total de línea (`precio_unit * cantidad / 1000`) usando `bigint` y *half-up*. */
export function calcularTotalLinea(precioUnitCentavos: number, cantidadMilli: number): number {
  const producto = BigInt(Math.trunc(precioUnitCentavos)) * BigInt(Math.trunc(cantidadMilli));
  if (producto >= 0n) {
    return Number((producto + 500n) / 1000n);
  }
  return -Number((-producto + 500n) / 1000n);
}

/** Alias semántico de `calcularTotalLinea`. */
export const multiplicarCantidadPrecio = calcularTotalLinea;

/** Calcula el IVA contenido en un precio final (`tasaBps = 1050` para 10,5%, `2100` para 21%). */
export function calcularIvaIncluido(totalCentavos: number, tasaBps: number): number {
  if (tasaBps <= 0 || totalCentavos === 0) return 0;
  const denom = BigInt(10_000 + Math.trunc(tasaBps));
  const negativo = totalCentavos < 0;
  const num = BigInt(Math.abs(Math.trunc(totalCentavos))) * BigInt(Math.trunc(tasaBps));
  // Half-up exacto para cualquier denominador (par o impar): (2*num + denom) / (2*denom).
  const res = Number((num * 2n + denom) / (denom * 2n));
  return negativo && res !== 0 ? -res : res;
}

/** Redondea un importe al múltiplo comercial de `pasoPesos` más cercano (*half-up*). */
export function redondearComercial(montoCentavos: number, pasoPesos: number): number {
  if (pasoPesos <= 0) return Math.trunc(montoCentavos);
  const paso = BigInt(Math.trunc(pasoPesos)) * 100n;
  const entero = Math.trunc(montoCentavos);
  const negativo = entero < 0;
  const mag = BigInt(entero) * (negativo ? -1n : 1n);
  const resto = mag % paso;
  const redondeado = resto * 2n >= paso ? mag + (paso - resto) : mag - resto;
  const val = redondeado > BigInt(MAX_CENTAVOS) ? MAX_CENTAVOS : Number(redondeado);
  return negativo && val !== 0 ? -val : val;
}

/** Calcula precio sugerido desde costo + markup (bps) + redondeo comercial (*half-up*). */
export function precioDesdeMarkup(
  costoCentavos: number,
  markupBps: number,
  redondeoPesos: number,
): number {
  const recargo = aplicarBpsHalfUp(costoCentavos, markupBps);
  const bruto = Math.trunc(costoCentavos) + recargo;
  const redondeado = redondearComercial(bruto, redondeoPesos);
  if (bruto > 0 && redondeado === 0) return bruto;
  return redondeado;
}

/** Calcula el margen bruto sobre venta en basis points (`(precio - costo) / precio * 10000`). */
export function calcularMargenBps(costoCentavos: number, precioCentavos: number): number {
  const precio = Math.trunc(precioCentavos);
  if (precio <= 0) return 0;
  const diff = BigInt(precio) - BigInt(Math.trunc(costoCentavos));
  const num = diff * 10_000n;
  const denom = BigInt(precio);
  // Half-up exacto para cualquier denominador (par o impar): (2*num + denom) / (2*denom).
  if (num >= 0n) {
    return Number((num * 2n + denom) / (denom * 2n));
  }
  return -Number((-num * 2n + denom) / (denom * 2n));
}

/**
 * Devuelve la fecha local de Argentina (`UTC-3` fijo, sin cambio de horario) en ISO `YYYY-MM-DD`.
 * Evita el desfase UTC entre las 21:00 y 23:59 hora local.
 */
export function hoyArgentinaYmd(ahora = new Date()): string {
  const arMs = ahora.getTime() - 3 * 60 * 60 * 1000;
  return new Date(arMs).toISOString().slice(0, 10);
}

/** Devuelve el primer día del mes actual en zona horaria Argentina (`YYYY-MM-01`). */
export function inicioMesArgentinaYmd(ahora = new Date()): string {
  return `${hoyArgentinaYmd(ahora).slice(0, 7)}-01`;
}
