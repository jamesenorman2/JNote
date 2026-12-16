import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Workspace } from '../../auth/session';
import { pagesOf, type Index, type PageRow } from '../../model/tree';
import { cssColor } from '../../model/colors';
import { shortDate, snippetOf } from '../../model/overview';
import type { NodeRec } from '../../store/db';
import { ContextMenu } from '../common/ContextMenu';
import type { MenuItem } from '../common/Menu';

export type ListSort = 'order' | 'edited' | 'name';
const SORT_KEY = 'jnote.listSort';
const titleOf = (p: NodeRec) => p.meta?.title || p.name.replace(/\.md$/, '') || 'Untitled';

/** The bodies of some pages, kept live (for snippets). */
export function useBodies(ws: Workspace, ids: string[]): Map<string, string> | undefined {
  return useLiveQuery(async () => {
    const rows = await ws.db.bodies.bulkGet(ids);
    return new Map(rows.filter((b) => !!b).map((b) => [b!.id, b!.body]));
  }, [ws, ids.join('|')]);
}

export function sortRows(rows: PageRow[], sort: ListSort): PageRow[] {
  if (sort === 'order') return rows;
  const out = [...rows];
  if (sort === 'name') out.sort((a, b) => titleOf(a.node).localeCompare(titleOf(b.node), undefined, { numeric: true, sensitivity: 'base' }));
  else out.sort((a, b) => (b.node.meta?.modified ?? '').localeCompare(a.node.meta?.modified ?? ''));
  return out;
}

/** The middle column of the three-column layout: the open folder's pages with their first lines and date. */
export function PageList({ ws, ix, folder, pageId, onOpenPage, onAddPage, menuFor }: {
  ws: Workspace;
  ix: Index;
  folder?: NodeRec;
  pageId?: string;
  onOpenPage: (page: NodeRec) => void;
  onAddPage: () => void;
  menuFor: (node: NodeRec) => MenuItem[];
}) {
  const [sort, setSort] = useState<ListSort>(() => (['order', 'edited', 'name'].includes(localStorage.getItem(SORT_KEY) ?? '') ? localStorage.getItem(SORT_KEY) as ListSort : 'order'));
  const choose = (s: ListSort) => { setSort(s); localStorage.setItem(SORT_KEY, s); };
  const rows = sortRows(pagesOf(ix, folder), sort);
  const bodies = useBodies(ws, rows.map((r) => r.node.id));
  const [menu, setMenu] = useState<{ x: number; y: number; node: NodeRec }>();

  return (
    <aside className="pagelist" aria-label={folder ? `Pages in ${folder.name}` : 'Pages'}>
      <div className="pagelist-head">
        <strong className="name">{folder?.name ?? 'Pages'}</strong>
        <select aria-label="Sort pages" value={sort} onChange={(e) => choose(e.target.value as ListSort)}>
          <option value="order">Library order</option>
          <option value="edited">Last edited</option>
          <option value="name">Name</option>
        </select>
      </div>
      {folder && <button className="add-row" onClick={onAddPage}>＋ Add new page</button>}
      {!folder && <p className="muted pad">Choose a folder in the library.</p>}
      {folder && !rows.length && <p className="muted pad">No pages here yet.</p>}
      {rows.map(({ node: p, level }) => {
        const body = bodies?.get(p.id);
        const c = cssColor(p.meta?.color);
        return (
          <button key={p.meta?.id ?? p.id} className={`list-item${p.id === pageId ? ' active' : ''}${level && sort === 'order' ? ' sub' : ''}`}
            style={c ? ({ ['--tab' as string]: c } as React.CSSProperties) : undefined}
            onClick={() => onOpenPage(p)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, node: p }); }}>
            <span className="li-title">{c && <span className="bm-dot" />}{titleOf(p)}</span>
            <span className="li-snippet">{body === undefined ? '' : snippetOf(body, 110)}</span>
            <span className="li-date">{shortDate(p.meta?.modified)}</span>
          </button>
        );
      })}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.node)} onClose={() => setMenu(undefined)} />}
    </aside>
  );
}
