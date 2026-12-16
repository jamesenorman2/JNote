/** Grey placeholder lines that gently shimmer while something loads, so screens never flash empty. */
export function Skeleton({ lines = 4, title = false, label }: { lines?: number; title?: boolean; label?: string }) {
  const widths = [92, 78, 85, 60, 88, 70, 95, 50];
  return (
    <div className="skeleton" role="status" aria-live="polite" aria-label={label ?? 'Loading'}>
      {title && <div className="sk-line sk-title" />}
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="sk-line" style={{ width: `${widths[i % widths.length]}%` }} />
      ))}
      {label && <p className="muted sk-label">{label}</p>}
    </div>
  );
}
