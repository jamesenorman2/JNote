import { useEffect, useMemo, useRef, useState } from 'react';
import type { Workspace } from '../auth/session';

export interface Command {
  id: string;
  label: string;
  /** Shortcut hint shown on the right, e.g. "Alt+N". */
  keys?: string;
  run: () => void;
}

type Item = { key: string; kind: 'page' | 'command'; label: string; hint: string; run: () => void };

/**
 * Ctrl+K quick switcher. Type to jump to a page; start with ">" (or choose from the list) for commands.
 * Arrow keys move, Enter runs, Esc closes. Searching uses the always-ready index, so it answers as you type.
 */
export function CommandPalette({ ws, commands, onOpenPage, onClose }: {
  ws: Workspace; commands: Command[];
  onOpenPage: (pageNodeId: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => input.current?.focus(), []);

  const items = useMemo<Item[]>(() => {
    const cmdMode = q.startsWith('>');
    const term = (cmdMode ? q.slice(1) : q).trim().toLowerCase();
    const cmdItems: Item[] = commands
      .filter((c) => !term || c.label.toLowerCase().includes(term))
      .map((c) => ({ key: `c:${c.id}`, kind: 'command', label: c.label, hint: c.keys ?? 'Command', run: c.run }));
    if (cmdMode) return cmdItems;
    if (!term) return []; // stays a small box until you type
    const pages: Item[] = ws.search.search(q.trim(), {}, 8).map((h) => ({
      key: `p:${h.doc.id}`, kind: 'page', label: h.doc.title, hint: h.doc.where, run: () => onOpenPage(h.doc.id),
    }));
    return [...pages, ...cmdItems.slice(0, 4)];
  }, [q, commands, ws, onOpenPage]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => { (list.current?.children[at] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const choose = (it?: Item) => { if (!it) return; onClose(); it.run(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Quick switcher" onKeyDown={onKey}>
        <input ref={input} className="palette-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes…  (> for commands)" aria-label="Search pages and commands" />
        {q.trim() && (
        <ul ref={list} className="palette-list" role="listbox">
          {items.map((it, i) => (
            <li key={it.key} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onMouseMove={() => setAt(i)} onClick={() => choose(it)}>
              <span className={`kind ${it.kind}`}>{it.kind === 'page' ? 'Page' : 'Cmd'}</span>
              <span className="label">{it.label}</span>
              <span className="hint">{it.hint}</span>
            </li>
          ))}
          {!items.length && <li className="none">Nothing found. Try fewer words, or &gt; for commands.</li>}
        </ul>
        )}
        {q.trim() && items.length > 0 && <div className="palette-foot"><span>↑↓ move</span><span>Enter open</span><span>Esc close</span></div>}
      </div>
    </div>
  );
}
