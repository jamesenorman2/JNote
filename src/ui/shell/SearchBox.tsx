import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Workspace } from '../../auth/session';

export interface Command {
  id: string;
  label: string;
  /** Shortcut hint shown on the right, e.g. "Alt+N". */
  keys?: string;
  run: () => void;
}

export interface FolderMatch { id: string; name: string; where: string; top: boolean }

type Item =
  | { key: string; kind: 'page'; title: string; where: string; snippet: string; terms: string[]; run: () => void }
  | { key: string; kind: 'folder'; title: string; where: string; top: boolean; run: () => void }
  | { key: string; kind: 'command'; title: string; hint: string; run: () => void };

/** Wraps every occurrence of the matched words (and the typed words) in <mark>. */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  const words = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length > 1))].sort((a, b) => b.length - a.length);
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>))}</>;
}

/**
 * The search box in the header: always there, answers while you type from the whole-library index
 * (titles, text, tags, folder names and text inside attachments), with the matching words highlighted.
 * Arrow keys move, Enter opens, Esc closes. Start with ">" for commands. Ctrl+K or "/" puts the cursor here.
 */
export function SearchBox({ ws, commands, open, onOpenChange, onOpenPage, onOpenFolder, findFolders, handbook, start }: {
  ws: Workspace; commands: Command[]; open: boolean; onOpenChange: (open: boolean) => void;
  onOpenPage: (pageNodeId: string) => void; onOpenFolder: (folderId: string) => void;
  findFolders: (q: string) => FolderMatch[];
  /** The Security Handbook's address, to carry a search over to it. */
  handbook?: string;
  /** Words to search for straight away (opened from a link in another tool). */
  start?: string;
}) {
  const [q, setQ] = useState(start ?? '');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const status = useSyncExternalStore(ws.search.subscribe, () => ws.search.status);

  // Opened from the keyboard (Ctrl+K): put the cursor in the box, ready to type over the last search.
  useEffect(() => {
    if (open && document.activeElement !== input.current) { input.current?.focus(); input.current?.select(); }
    if (!open && document.activeElement === input.current) input.current?.blur();
  }, [open]);
  // Click or tap anywhere else closes the results.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onOpenChange(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open, onOpenChange]);

  const items = useMemo<Item[]>(() => {
    const cmdMode = q.startsWith('>');
    const term = (cmdMode ? q.slice(1) : q).trim().toLowerCase();
    const cmds: Item[] = commands
      .filter((c) => !term || c.label.toLowerCase().includes(term))
      .map((c) => ({ key: `c:${c.id}`, kind: 'command', title: c.label, hint: c.keys ?? '', run: c.run }));
    if (cmdMode) return cmds;
    if (!term) return [];
    const typed = term.split(/\s+/);
    const pages: Item[] = ws.search.search(q.trim(), {}, 30).map((h) => ({
      key: `p:${h.doc.id}`, kind: 'page', title: h.doc.title, where: h.doc.where, snippet: h.snippet,
      terms: [...h.terms, ...typed], run: () => onOpenPage(h.doc.id),
    }));
    const folders: Item[] = findFolders(term).slice(0, 4).map((f) => ({
      key: `f:${f.id}`, kind: 'folder', title: f.name, where: f.where, top: f.top, run: () => onOpenFolder(f.id),
    }));
    const over: Item[] = handbook ? [{ key: 'handbook', kind: 'command', title: `Search the handbook for “${q.trim()}”`, hint: 'Opens the handbook', run: () => void window.open(`${handbook}/?q=${encodeURIComponent(q.trim())}`, '_blank', 'noopener') }] : [];
    return [...folders, ...pages, ...over, ...cmds.slice(0, 3)];
  }, [q, commands, ws, onOpenPage, onOpenFolder, findFolders, handbook, status.indexed]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => { (list.current?.querySelector('[aria-selected="true"]') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const choose = (it?: Item) => {
    if (!it) return;
    onOpenChange(false);
    it.run();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onOpenChange(true); setAt((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (q && open) setQ(''); else onOpenChange(false); }
  };

  const show = open && q.trim().length > 0;
  const pageCount = items.filter((i) => i.kind === 'page').length;
  return (
    <div ref={box} className={`topsearch${show ? ' open' : ''}`} onKeyDown={onKey}>
      <svg className="search-icon" viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input
        ref={input}
        type="search"
        enterKeyHint="search"
        value={q}
        onChange={(e) => { setQ(e.target.value); onOpenChange(true); }}
        onFocus={() => onOpenChange(true)}
        placeholder="Search all notebooks"
        aria-label="Search all notebooks"
        aria-expanded={show}
        aria-controls="search-results"
        role="combobox"
      />
      <kbd className="search-key" aria-hidden>Ctrl K</kbd>
      {show && (
        <div className="search-pop">
          <ul ref={list} id="search-results" className="search-list" role="listbox">
            {items.map((it, i) => (
              <li key={it.key} role="option" aria-selected={i === at} className={`${it.kind}${i === at ? ' on' : ''}`} onMouseMove={() => setAt(i)} onClick={() => choose(it)}>
                {it.kind === 'page' && (
                  <>
                    <div className="r-head"><span className="r-title"><Marked text={it.title} terms={it.terms} /></span><span className="r-where">{it.where}</span></div>
                    {it.snippet && <div className="r-snippet"><Marked text={it.snippet} terms={it.terms} /></div>}
                  </>
                )}
                {it.kind === 'folder' && (
                  <div className="r-head"><span className="r-kind">{it.top ? 'Notebook' : 'Folder'}</span><span className="r-title"><Marked text={it.title} terms={[q.trim()]} /></span><span className="r-where">{it.where}</span></div>
                )}
                {it.kind === 'command' && (
                  <div className="r-head"><span className="r-kind">{it.key === 'handbook' ? 'Handbook' : 'Command'}</span><span className="r-title">{it.title}</span><span className="r-where">{it.hint}</span></div>
                )}
              </li>
            ))}
            {!items.length && <li className="none">Nothing found. Try fewer or shorter words.</li>}
          </ul>
          <div className="search-foot">
            <span>{q.startsWith('>') ? 'Commands' : `${pageCount}${pageCount === 30 ? '+' : ''} page${pageCount === 1 ? '' : 's'}`}</span>
            {!status.ready && status.total > 0 && <span className="indexing">Indexing {status.indexed.toLocaleString()} of {status.total.toLocaleString()} pages…</span>}
            <span className="grow" />
            <span className="keys">↑↓ move · Enter open · Esc close · &gt; commands</span>
          </div>
        </div>
      )}
    </div>
  );
}
