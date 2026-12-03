import { useEffect, useRef, useState } from 'react';

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean } | 'sep';

/** A small drop-down of labelled actions. Closes on outside click, Escape or choosing an item. */
export function Menu({ label, title, items, className = 'ghost' }: { label: string; title?: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="menu" ref={box}>
      <button className={className} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label} ▾</button>
      {open && (
        <div className="menu-pop" role="menu">
          {items.map((it, i) =>
            it === 'sep' ? (
              <hr key={i} />
            ) : (
              <button key={it.label} role="menuitem" className={it.danger ? 'danger' : ''} disabled={it.disabled} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
