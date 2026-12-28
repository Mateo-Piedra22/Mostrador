/**
 * Control segmentado compacto para alternar vistas o formatos (`58mm`/`80mm`/`A4`).
 */

export interface OpcionSegmento<T extends string> {
  valor: T;
  etiqueta: string;
}

export function SegmentedControl<T extends string>({
  ariaLabel,
  opciones,
  valor,
  onChange,
}: {
  ariaLabel: string;
  opciones: Array<OpcionSegmento<T>>;
  valor: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {opciones.map((op) => (
        <button
          key={op.valor}
          type="button"
          className="segmented-btn"
          aria-pressed={valor === op.valor}
          onClick={() => onChange(op.valor)}
        >
          {op.etiqueta}
        </button>
      ))}
    </div>
  );
}
