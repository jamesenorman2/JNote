import { useState } from 'react';
import { folderChildren, notebooks, pagesOf, pathTo, type Index } from '../../model/tree';
import type { NodeRec } from '../../store/db';
import { ContextMenu } from '../common/ContextMenu';
import type { MenuItem } from '../common/Menu';

const MAX_ITEMS = 40;
const titleOf = (p: NodeRec) => p.meta?.title || p.name.replace(/\.md$/, '') || 'Untitled';

/**
 * The path above the page ("Projects › Site A › Doors"), each part a button that drops down what is inside it
 * (its folders, then its pages), so you can jump sideways without the library. "Notebooks" lists the notebooks.
 */
export function Crumbs({ ix, folder, page, onOpenFolder, onOpenPage }: {
  ix: Index;
  folder?: NodeRec;
  page?: NodeRec;
  onOpenFolder: (f: NodeRec) => void;
  onOpenPage: (p: NodeRec) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] }>();
  const at = page ? ix.byId.get(page.parentId) : folder;
  if (!at) return null;
  const path = pathTo(ix, at.id);
  if (!path.length) return null;

  const show = (e: React.MouseEvent, items: MenuItem[]) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };
  const inside = (f: NodeRec): MenuItem[] => {
    const subs = folderChildren(ix, f).map<MenuItem>((s) => ({ label: `${s.name} ›`, onClick: () => onOpenFolder(s) }));
    const pages = pagesOf(ix, f).map<MenuItem>(({ node: p, level }) => ({ label: `${level ? '– ' : ''}${titleOf(p)}`, checked: p.id === page?.id, onClick: () => onOpenPage(p) }));
    const all = [...subs, ...(subs.length && pages.length ? (['sep'] as MenuItem[]) : []), ...pages];
    const extra = all.length - MAX_ITEMS;
    return [
      { label: `Open “${f.name}”`, onClick: () => onOpenFolder(f) },
      ...(all.length ? (['sep'] as MenuItem[]) : []),
      ...all.slice(0, MAX_ITEMS),
      ...(extra > 0 ? [{ label: `${extra} more: open the folder`, onClick: () => onOpenFolder(f) }] : []),
    ];
  };
  const books = (): MenuItem[] => notebooks(ix).map((n) => ({ label: n.name, checked: n.id === path[0].id, onClick: () => onOpenFolder(n) }));

  return (
    <nav className="crumbs path" aria-label="Where this is">
      <button className="crumb" title="All notebooks" onClick={(e) => show(e, books())}>Notebooks<span className="caret" aria-hidden>▾</span></button>
      {path.map((f) => (
        <span key={f.id} className="crumb-part">
          <span className="crumb-arrow" aria-hidden>›</span>
          <button className="crumb" title={`What is in ${f.name}`} onClick={(e) => show(e, inside(f))}>{f.name}<span className="caret" aria-hidden>▾</span></button>
        </span>
      ))}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(undefined)} />}
    </nav>
  );
}
