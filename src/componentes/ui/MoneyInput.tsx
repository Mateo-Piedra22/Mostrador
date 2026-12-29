/**
 * Entrada monetaria exacta (`es-AR`, sin flotantes) con prefijo `$` fijo,
 * sanitización robusta de pegado/entrada y formato limpio al perder foco.
 */

import {
  useId,
  type ClipboardEventHandler,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type Ref,
} from "react";
import { formatearCentavosParaInput, parsearCentavosEs } from "../../lib/dinero";

const PREFIJOS_MONEDA_REGEX = /^(?:ARS|USD|EUR|US\$|\$|€)/i;

/**
 * Limpia caracteres de moneda, espacios y signos no permitidos manteniendo
 * intactos separadores de miles/decimales válidos durante la escritura (`es-AR`).
 */
export function sanitizarEntradaMonetaria(crudo: string, permitirNegativo = false): string {
  let texto = crudo.replace(/[\s\u00a0]+/g, "");
  let negativo = false;

  // Quita prefijos de moneda y signos al inicio en cualquier orden (ej.: "$ -1.234,56").
  let progreso = true;
  while (progreso && texto.length > 0) {
    progreso = false;
    const matchMoneda = texto.match(PREFIJOS_MONEDA_REGEX);
    if (matchMoneda) {
      texto = texto.slice(matchMoneda[0].length);
      progreso = true;
      continue;
    }
    if (texto.startsWith("+")) {
      texto = texto.slice(1);
      progreso = true;
      continue;
    }
    if (texto.startsWith("-")) {
      if (permitirNegativo) negativo = true;
      texto = texto.slice(1);
      progreso = true;
    }
  }

  const soloNumSep = texto.replace(/[^0-9.,]/g, "");
  const idxComa = soloNumSep.indexOf(",");
  let limpio = "";

  if (idxComa !== -1) {
    const izq = soloNumSep.slice(0, idxComa).replaceAll(",", "");
    const der = soloNumSep.slice(idxComa + 1).replace(/[^0-9]/g, "").slice(0, 2);
    limpio = `${izq},${der}`;
  } else {
    limpio = soloNumSep;
  }

  if (permitirNegativo && negativo) {
    return `-${limpio}`;
  }
  return limpio;
}

function parsearCentavosConSignoOpcional(
  entrada: string,
  permitirNegativo: boolean,
): number | null {
  const texto = entrada.trim();
  if (!texto) return null;
  if (texto.startsWith("-")) {
    if (!permitirNegativo) return null;
    const mag = parsearCentavosEs(texto.slice(1));
    if (mag === null) return null;
    return mag === 0 ? 0 : -mag;
  }
  return parsearCentavosEs(texto);
}

export function MoneyInput({
  ref,
  id: idProp,
  etiqueta,
  ariaLabel,
  valor,
  prefijo = "$",
  placeholder = "0,00",
  deshabilitado = false,
  permitirNegativo = false,
  error,
  onChange,
  onBlur,
  onKeyDown,
  onPaste,
}: {
  ref?: Ref<HTMLInputElement> | undefined;
  id?: string | undefined;
  etiqueta?: string | undefined;
  ariaLabel?: string | undefined;
  valor: string;
  prefijo?: string | undefined;
  placeholder?: string | undefined;
  deshabilitado?: boolean | undefined;
  permitirNegativo?: boolean | undefined;
  error?: string | null | undefined;
  onChange: (next: string) => void;
  onBlur?: FocusEventHandler<HTMLInputElement> | undefined;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement> | undefined;
  onPaste?: ClipboardEventHandler<HTMLInputElement> | undefined;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;

  const campo = (
    <div className="input-afijo">
      <span className="input-afijo-tag" aria-hidden="true">
        {prefijo}
      </span>
      <input
        ref={ref}
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className="mono"
        placeholder={placeholder}
        disabled={deshabilitado}
        aria-label={!etiqueta ? ariaLabel : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        value={valor}
        onChange={(e) => onChange(sanitizarEntradaMonetaria(e.target.value, permitirNegativo))}
        onPaste={(e) => {
          onPaste?.(e);
          if (e.defaultPrevented) return;
          const pegado = e.clipboardData?.getData("text");
          if (typeof pegado !== "string") return;
          e.preventDefault();
          const inicio = e.currentTarget.selectionStart ?? 0;
          const fin = e.currentTarget.selectionEnd ?? valor.length;
          const combinado = `${valor.slice(0, inicio)}${pegado}${valor.slice(fin)}`;
          onChange(sanitizarEntradaMonetaria(combinado, permitirNegativo));
        }}
        onBlur={(e) => {
          const centavos = parsearCentavosConSignoOpcional(valor, permitirNegativo);
          if (centavos !== null) {
            const formateado = formatearCentavosParaInput(centavos);
            if (formateado !== valor) onChange(formateado);
          }
          onBlur?.(e);
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );

  if (!etiqueta) return campo;

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {campo}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** Entrada numérica de cantidad con sufijo de unidad (`un`, `kg`, `m`). */
export function QuantityInput({
  id: idProp,
  etiqueta,
  ariaLabel,
  valor,
  unidad = "un",
  placeholder = "1",
  deshabilitado = false,
  error,
  onChange,
}: {
  id?: string | undefined;
  etiqueta?: string | undefined;
  ariaLabel?: string | undefined;
  valor: string;
  unidad?: string | undefined;
  placeholder?: string | undefined;
  deshabilitado?: boolean | undefined;
  error?: string | null | undefined;
  onChange: (next: string) => void;
}) {
  const genId = useId();
  const id = idProp ?? genId;
  const errId = `${id}-err`;

  const campo = (
    <div className="input-afijo">
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className="mono"
        placeholder={placeholder}
        disabled={deshabilitado}
        aria-label={!etiqueta ? ariaLabel : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="input-afijo-tag" aria-hidden="true">
        {unidad}
      </span>
    </div>
  );

  if (!etiqueta) return campo;

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {campo}
      {error && (
        <span id={errId} className="texto-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
