import { useEffect, useRef, useState, type CSSProperties } from 'react';

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; /** CSS colour: shows a colour dot before the label. */ swatch?: string; checked?: boolean } | 'sep';

/**
 * A small drop-down of labelled actions. Closes on outside click, Escape or choosing an item.
 * `fixed` opens it at the button's screen position, so it is not clipped inside a scrolling list.
 */
export function Menu({ label, title, items, className = 'ghost', caret = true, fixed = false }: {
  label: string; title?: string; items: MenuItem[]; className?: string; caret?: boolean; fixed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number }>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    if (fixed) window.addEventListener('resize', close);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); window.removeEventListener('resize', close); };
  }, [open, fixed]);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (fixed && !open) {
      const r = e.currentTarget.getBoundingClientRect();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 15;
      setAt({ x: Math.max(8, Math.min(r.left, window.innerWidth - 16 * rem)), y: r.bottom + 4 });
    }
    setOpen((o) => !o);
  };
  const style = fixed && at ? ({ '--x': `${at.x}px`, '--y': `${at.y}px` } as CSSProperties) : undefined;
  return (
    <div className="menu" ref={box}>
      <button className={className} title={title} aria-label={title && !caret ? title : undefined} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>{label}{caret ? ' ▾' : ''}</button>
      {open && (
        <div className={`menu-pop${fixed ? ' fixed' : ''}`} role="menu" style={style}>
          {items.map((it, i) =>
            it === 'sep' ? (
              <hr key={i} />
            ) : (
              <button key={it.label} role="menuitem" className={it.danger ? 'danger' : ''} disabled={it.disabled} onClick={() => { setOpen(false); it.onClick(); }}>{it.swatch !== undefined && <span className="swatch" style={{ background: it.swatch }} />}{it.label}{it.checked && <span className="tick"> ✓</span>}</button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
