import { useEffect, useMemo, useState } from 'react';
import type { Workspace } from '../../auth/session';
import { pagesBelow } from '../../model/nav';
import { hasOpenTodo, isSameDay } from '../../model/overview';
import type { Index } from '../../model/tree';
import type { NodeRec } from '../../store/db';

const SMART_MAX = 6;
const titleOf = (n: NodeRec) => n.meta?.title ?? n.name;

/**
 * The lists above the notebook tree: Pinned, Recent (this device), and the smart lists from Settings
 * (Edited today, Open to-dos, Inbox to sort). Each heading folds its list away (remembered on this device).
 */
export function QuickLists({ ws, ix, top, page, smartLists, onOpenPage, onShowAll, onOpenFolder }: {
  ws: Workspace;
  ix: Index;
  top: NodeRec[];
  page?: NodeRec;
  smartLists: boolean;
  onOpenPage: (nodeId: string) => void;
  onShowAll: (tab: 'search' | 'todos') => void;
  onOpenFolder: (folderId: string) => void;
}) {
  const [folded, setFolded] = useState<Record<string, boolean | undefined>>(() => {
    try { return JSON.parse(localStorage.getItem('jnote.quickFolded') ?? '{}') as Record<string, boolean>; } catch { return {}; }
  });
  const toggleFold = (k: string) => setFolded((f) => {
    const next = { ...f, [k]: !f[k] };
    localStorage.setItem('jnote.quickFolded', JSON.stringify(next));
    return next;
  });

  const pinned = useMemo(
    () => [...ix.byId.values()].filter((n) => n.kind === 'page' && n.meta?.pinned === true).sort((a, b) => titleOf(a).localeCompare(titleOf(b))),
    [ix],
  );

  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('jnote.recent') ?? '[]') as string[]; } catch { return []; }
  });
  const currentMetaId = page?.meta?.id;
  useEffect(() => {
    if (!currentMetaId) return;
    setRecentIds((ids) => {
      const next = [currentMetaId, ...ids.filter((i) => i !== currentMetaId)].slice(0, 8);
      localStorage.setItem('jnote.recent', JSON.stringify(next));
      return next;
    });
  }, [currentMetaId]);
  const recent = useMemo(() => {
    const byMeta = new Map<string, NodeRec>();
    for (const n of ix.byId.values()) if (n.kind === 'page' && n.meta?.id) byMeta.set(n.meta.id, n);
    return recentIds.map((m) => byMeta.get(m)).filter((n): n is NodeRec => !!n && n.id !== page?.id).slice(0, 5);
  }, [ix, recentIds, page?.id]);

  // Smart lists: worked out from what is on this device, so they also work offline.
  const editedToday = useMemo(() => {
    if (!smartLists) return [];
    return [...ix.byId.values()]
      .filter((n) => n.kind === 'page' && isSameDay(n.meta?.modified))
      .sort((a, b) => (b.meta?.modified ?? '').localeCompare(a.meta?.modified ?? ''));
  }, [ix, smartLists]);
  const inbox = useMemo(() => {
    const box = smartLists ? top.find((t) => t.name.toLowerCase() === 'inbox') : undefined;
    return box ? { folder: box, pages: pagesBelow(ix, box).map((p) => p.node) } : undefined;
  }, [ix, top, smartLists]);
  const [todoIds, setTodoIds] = useState<string[]>([]);
  useEffect(() => {
    if (!smartLists) return;
    let stop = false;
    // Reading every page is not free: wait for typing to pause, then look for unticked boxes.
    const t = setTimeout(() => {
      const found: string[] = [];
      void ws.db.bodies.each((b) => { if (hasOpenTodo(b.body)) found.push(b.id); }).then(() => { if (!stop) setTodoIds(found); }).catch(() => {});
    }, 1500);
    return () => { stop = true; clearTimeout(t); };
  }, [ws, ix, smartLists]);
  const todoPages = useMemo(
    () => todoIds.map((id) => ix.byId.get(id)).filter((n): n is NodeRec => !!n && n.kind === 'page')
      .sort((a, b) => (b.meta?.modified ?? '').localeCompare(a.meta?.modified ?? '')),
    [ix, todoIds],
  );

  const head = (k: string, label: string, n: number) => (
    <h3><button className="quick-head" aria-expanded={!folded[k]} onClick={() => toggleFold(k)}>
      <span className="twisty" aria-hidden>{folded[k] ? '▸' : '▾'}</span>{label}{folded[k] ? <span className="count">{n}</span> : null}
    </button></h3>
  );
  const list = (k: string, label: string, items: NodeRec[], max = Infinity, more?: { label: string; run: () => void }) => items.length > 0 && (
    <>
      {head(k, label, items.length)}
      {!folded[k] && items.slice(0, max).map((n) => (
        <button key={n.id} className={`page-row${n.id === page?.id ? ' active' : ''}`} onClick={() => onOpenPage(n.id)} title={titleOf(n)}>
          <span className="name">{titleOf(n)}</span>
        </button>
      ))}
      {!folded[k] && items.length > max && more && <button className="page-row more" onClick={more.run}>{more.label}</button>}
    </>
  );

  const any = pinned.length + recent.length + (smartLists ? editedToday.length + todoPages.length + (inbox?.pages.length ?? 0) : 0);
  if (!any) return null;
  return (
    <div className="quick">
      {list('pinned', 'Pinned', pinned)}
      {list('recent', 'Recent', recent)}
      {smartLists && (
        <>
          {list('today', 'Edited today', editedToday, SMART_MAX, { label: `All ${editedToday.length}: search by date…`, run: () => onShowAll('search') })}
          {list('todos', 'Open to-dos', todoPages, SMART_MAX, { label: `All ${todoPages.length} pages with to-dos…`, run: () => onShowAll('todos') })}
          {inbox && list('inbox', 'Inbox to sort', inbox.pages, SMART_MAX, { label: `All ${inbox.pages.length} in the Inbox…`, run: () => onOpenFolder(inbox.folder.id) })}
        </>
      )}
    </div>
  );
}
