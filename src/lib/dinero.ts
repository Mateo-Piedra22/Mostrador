/**
 * Aritmética monetaria, cuantitativa y fiscal exacta (paridad 1:1 con `src-tauri/src/core/dinero.rs`).
 *
 * Todas las cifras se operan en enteros `bigint` o `number` seguro (centavos, milésimas y puntos base).
 */

export const MAX_PESOS_ENTEROS = 99_999_999_999;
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

/** Formatea centavos en estilo rioplatense (`$1.245.000,50`, `-$450,00`). */
export function formatearCentavosEs(centavos: number, simbolo = "$"): string {
  const negativo = centavos < 0;
  const mag = Math.abs(Math.trunc(centavos));
  const pesos = Math.floor(mag / 100);
  const frac = mag % 100;
  const digitos = String(pesos);
  let salida = negativo ? `-${simbolo}` : simbolo;
  for (let i = 0; i < digitos.length; i += 1) {
    if (i > 0 && (digitos.length - i) % 3 === 0) {
      salida += ".";
    }
    salida += digitos[i];
  }
  return `${salida},${String(frac).padStart(2, "0")}`;
}

/** Formatea milésimas quitando ceros decimales sobrantes (`1500` → `"1,5"`). */
export function formatearMilesimasEs(milesimas: number): string {
  const negativo = milesimas < 0;
  const mag = Math.abs(Math.trunc(milesimas));
  const entero = Math.floor(mag / 1000);
  const frac = mag % 1000;
  const signo = negativo ? "-" : "";
  if (frac === 0) return `${signo}${entero}`;
  const recortado = String(frac).padStart(3, "0").replace(/0+$/, "");
  return `${signo}${entero},${recortado}`;
}

/** Calcula el IVA contenido en un precio final (`tasaBps = 1050` para 10,5%, `2100` para 21%). */
export function calcularIvaIncluido(totalCentavos: number, tasaBps: number): number {
  if (tasaBps <= 0 || totalCentavos === 0) return 0;
  const denom = BigInt(10_000 + tasaBps);
  const negativo = totalCentavos < 0;
  const num = BigInt(Math.abs(Math.trunc(totalCentavos))) * BigInt(tasaBps);
  const res = Number((num + denom / 2n) / denom);
  return negativo ? -res : res;
}
