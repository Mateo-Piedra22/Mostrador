/**
 * Placeholders geométricos estables para evitar saltos visuales mientras cargan listas.
 */

export function Skeleton({ filas = 4 }: { filas?: number | undefined }) {
  return (
    <div className="form-stack" role="status" aria-label="Cargando…">
      {Array.from({ length: filas }).map((_, idx) => (
        <div
          key={idx}
          className={`skeleton-line ${idx % 2 === 0 ? "skeleton-line-full" : "skeleton-line-corto"}`}
        />
      ))}
    </div>
  );
}
