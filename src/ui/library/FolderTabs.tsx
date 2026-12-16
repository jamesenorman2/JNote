import { useEffect, useRef, useState } from 'react';
import { folderChildren, pagesOf, type Index } from '../../model/tree';
import { cssColor } from '../../model/colors';
import type { NodeRec } from '../../store/db';
import { ContextMenu } from '../common/ContextMenu';
import type { MenuItem } from '../common/Menu';
import { FolderIcon } from './Outline';

/**
 * The open folder's contents as a row of tabs across the top (OneNote-style bookmarks): sub-folders first, then pages,
 * in the same order as the library. Click to open; right-click (or press and hold) to colour a tab.
 */
export function FolderTabs({ ix, folder, pageId, isNotebook, onOpenPage, onOpenFolder, menuFor }: {
  ix: Index;
  folder: NodeRec;
  pageId?: string;
  isNotebook: boolean;
  onOpenPage: (page: NodeRec) => void;
  onOpenFolder: (folder: NodeRec) => void;
  menuFor: (node: NodeRec) => MenuItem[];
}) {
  const folders = folderChildren(ix, folder);
  const pages = pagesOf(ix, folder);
  const parent = isNotebook ? undefined : ix.byId.get(folder.parentId);
  const [menu, setMenu] = useState<{ x: number; y: number; node: NodeRec }>();
  const strip = useRef<HTMLDivElement>(null);

  // Keep the open page's tab in view when the strip scrolls sideways.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('.ftab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pageId, folder.id]);

  if (!folders.length && !pages.length && !parent) return null;
  const open = (e: React.MouseEvent, node: NodeRec) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, node });
  };
  const tint = (node: NodeRec) => {
    const c = cssColor(node.kind === 'folder' ? node.sidecar?.color : node.meta?.color);
    return c ? ({ ['--tab' as string]: c } as React.CSSProperties) : undefined;
  };

  return (
    <nav className="ftabs" aria-label={`Contents of ${folder.name}`}>
      <div className="ftabs-strip" ref={strip} role="tablist">
        {parent && (
          <button className="ftab up" title={`Back to ${parent.name}`} onClick={() => onOpenFolder(parent)}>
            ‹ {parent.name}
          </button>
        )}
        {folders.map((f) => (
          <button key={f.id} role="tab" aria-selected={false} className={`ftab folder${tint(f) ? ' tinted' : ''}`} style={tint(f)}
            onClick={() => onOpenFolder(f)} onContextMenu={(e) => open(e, f)} title={f.name}>
            <FolderIcon />
            <span className="name">{f.name}</span>
          </button>
        ))}
        {pages.map(({ node: p, level }) => {
          const active = p.id === pageId;
          const title = p.meta?.title ?? p.name.replace(/\.md$/, '');
          return (
            <button key={p.meta?.id ?? p.id} role="tab" aria-selected={active}
              className={`ftab page${active ? ' active' : ''}${level ? ' sub' : ''}${tint(p) ? ' tinted' : ''}`} style={tint(p)}
              onClick={() => onOpenPage(p)} onContextMenu={(e) => open(e, p)} title={title}>
              <span className="name">{title || 'Untitled'}</span>
            </button>
          );
        })}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.node)} onClose={() => setMenu(undefined)} />}
    </nav>
  );
}
