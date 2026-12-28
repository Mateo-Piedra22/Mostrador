/**
 * Validaciones compartidas (paridad 1:1 con `src-tauri/src/core/validacion.rs`).
 */

/** Valida un CUIT/CUIL argentino con algoritmo oficial Módulo 11 (ARCA/AFIP). */
export function validarCuitArgentino(raw: string): string | null {
  const digitos = raw.replace(/\D/g, "");
  if (digitos.length !== 11) return null;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 10; i += 1) {
    suma += (pesos[i] ?? 0) * Number(digitos[i]);
  }
  const resto = suma % 11;
  const verificador = resto === 0 ? 0 : resto === 1 ? 9 : 11 - resto;
  if (Number(digitos[10]) !== verificador) return null;
  return `${digitos.slice(0, 2)}-${digitos.slice(2, 10)}-${digitos.slice(10, 11)}`;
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

/** Valida PIN numérico estricto de 4 a 12 dígitos. */
export function validarPin(raw: string): boolean {
  return /^\d{4,12}$/.test(raw.trim());
}
