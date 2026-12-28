/**
 * Validaciones compartidas (paridad 1:1 con `src-tauri/src/core/validacion.rs`).
 */

const PREFIJOS_CUIT_VALIDOS = new Set([
  "20",
  "23",
  "24",
  "27",
  "30",
  "33",
  "34",
  "50",
  "51",
  "55",
]);

/** Recorta espacios y valida que el texto no esté vacío ni supere `maxChars`. */
export function validarTextoObligatorio(raw: string, maxChars: number): string | null {
  const limpio = raw.trim();
  if (!limpio || Array.from(limpio).length > maxChars) return null;
  return limpio;
}

/** Valida un SKU interno (1..40 caracteres alfanuméricos, punto, guion, barra o guion bajo). */
export function validarSku(raw: string): string | null {
  const limpio = validarTextoObligatorio(raw, 40);
  if (!limpio) return null;
  return /^[A-Za-z0-9._/-]+$/.test(limpio) ? limpio : null;
}

/** Formatea en vivo un CUIT/CUIL mientras el usuario escribe (`20-12345678-9`). */
export function formatearCuitEnVivo(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 10) return `${d.slice(0, 2)}-${d.slice(2)}`;
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10, 11)}`;
}

/**
 * Valida un CUIT/CUIL argentino con algoritmo oficial Módulo 11 (ARCA/AFIP),
 * prefijos reconocidos y rechazo de `resto === 1` en `20/27/30`.
 */
export function validarCuitArgentino(raw: string): string | null {
  const digitos = raw.replace(/\D/g, "");
  if (digitos.length !== 11) return null;
  const prefijo = digitos.slice(0, 2);
  if (!PREFIJOS_CUIT_VALIDOS.has(prefijo)) return null;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 10; i += 1) {
    suma += (pesos[i] ?? 0) * Number(digitos[i]);
  }
  const resto = suma % 11;
  let verificador: number;
  if (resto === 0) {
    verificador = 0;
  } else if (resto === 1) {
    if (prefijo === "20" || prefijo === "27" || prefijo === "30") return null;
    verificador = 9;
  } else {
    verificador = 11 - resto;
  }
  if (Number(digitos[10]) !== verificador) return null;
  return `${digitos.slice(0, 2)}-${digitos.slice(2, 10)}-${digitos.slice(10, 11)}`;
}

export interface ResultadoCbuCvu {
  tipo: "cbu" | "cvu";
  digitos: string;
}

/** Valida un CBU (bancario) o CVU (billetera/PSP) argentino con doble dígito verificador BCRA. */
export function validarCbuCvu(raw: string): ResultadoCbuCvu | null {
  const digitos = raw.replace(/\D/g, "");
  if (digitos.length !== 22) return null;
  const pesosB1 = [7, 1, 3, 9, 7, 1, 3];
  let sumaB1 = 0;
  for (let i = 0; i < 7; i += 1) {
    sumaB1 += (pesosB1[i] ?? 0) * Number(digitos[i]);
  }
  const dv1 = (10 - (sumaB1 % 10)) % 10;
  if (Number(digitos[7]) !== dv1) return null;

  const pesosB2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
  let sumaB2 = 0;
  for (let i = 0; i < 13; i += 1) {
    sumaB2 += (pesosB2[i] ?? 0) * Number(digitos[8 + i]);
  }
  const dv2 = (10 - (sumaB2 % 10)) % 10;
  if (Number(digitos[21]) !== dv2) return null;

  return {
    tipo: digitos.startsWith("000") ? "cvu" : "cbu",
    digitos,
  };
}

/** Valida un DNI argentino (7 u 8 dígitos numéricos, admite puntos separadores). */
export function validarDniArgentino(raw: string): string | null {
  const limpio = raw.trim();
  if (!limpio || !/^[0-9.]+$/.test(limpio)) return null;
  const digitos = limpio.replace(/\./g, "");
  if (digitos.length < 7 || digitos.length > 8) return null;
  return digitos;
}

/** Valida un código EAN-13 verificando longitud exacta y dígito verificador GS1. */
export function validarEan13(raw: string): boolean {
  const limpio = raw.trim();
  if (!/^\d{13}$/.test(limpio)) return false;
  let suma = 0;
  for (let i = 0; i < 12; i += 1) {
    const digito = Number(limpio[i]);
    suma += i % 2 === 0 ? digito : digito * 3;
  }
  const verificador = (10 - (suma % 10)) % 10;
  return Number(limpio[12]) === verificador;
}

/** Valida un código EAN-8 verificando longitud exacta y dígito verificador GS1. */
export function validarEan8(raw: string): boolean {
  const limpio = raw.trim();
  if (!/^\d{8}$/.test(limpio)) return false;
  let suma = 0;
  for (let i = 0; i < 7; i += 1) {
    const digito = Number(limpio[i]);
    suma += i % 2 === 0 ? digito * 3 : digito;
  }
  const verificador = (10 - (suma % 10)) % 10;
  return Number(limpio[7]) === verificador;
}

/** Valida teléfono opcional: entre 6 y 20 dígitos reales, sin puntos ni basura. */
export function validarTelefono(raw: string): boolean {
  const limpio = raw.trim();
  if (limpio.length === 0) return true;
  if (limpio.length > 30) return false;
  if (!/^[0-9 +()-]+$/.test(limpio)) return false;
  const cantDigitos = (limpio.match(/\d/g) ?? []).length;
  return cantDigitos >= 6 && cantDigitos <= 20;
}

/** Valida un correo electrónico opcional. */
export function validarEmail(raw: string): boolean {
  const limpio = raw.trim();
  if (limpio.length === 0) return true;
  if (limpio.length > 120 || /\s/.test(limpio)) return false;
  const partes = limpio.split("@");
  if (partes.length !== 2) return false;
  const [usuario, dominio] = partes;
  if (!usuario || !dominio) return false;
  return dominio.includes(".") && !dominio.startsWith(".") && !dominio.endsWith(".");
}

const CORRECCIONES_DOMINIO: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmai.com": "gmail.com",
  "hotmial.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "outlok.com": "outlook.com",
  "yaho.com": "yahoo.com",
};

/** Sugiere una corrección ante errores tipográficos frecuentes en dominios de correo. */
export function sugerirTypoEmail(raw: string): string | null {
  const limpio = raw.trim().toLowerCase();
  const idx = limpio.indexOf("@");
  if (idx <= 0) return null;
  const usuario = raw.trim().slice(0, idx);
  const dominio = limpio.slice(idx + 1);
  const sugerido = CORRECCIONES_DOMINIO[dominio];
  return sugerido ? `${usuario}@${sugerido}` : null;
}

/** Valida PIN numérico estricto de 4 a 12 dígitos. */
export function validarPin(raw: string): boolean {
  return /^\d{4,12}$/.test(raw.trim());
}

/** Tope legal vigente para Consumidor Final sin DNI/CUIT (ARCA RG 5700/2025: $10.000.000). */
export const TOPE_CONSUMIDOR_FINAL_ANONIMO_CENTAVOS = 1_000_000_000;

/** Indica si una operación alcanza o supera el umbral RG 5700/2025 sin documento del comprador. */
export function requiereIdentificacionConsumidorFinal(
  totalCentavos: number,
  documentoCliente?: string | null,
): boolean {
  if (totalCentavos < TOPE_CONSUMIDOR_FINAL_ANONIMO_CENTAVOS) return false;
  const docLimpio = (documentoCliente ?? "").replace(/[^0-9A-Za-z]/g, "");
  return docLimpio.length === 0;
}
