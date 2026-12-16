import { cssColor } from '../../model/colors';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { OutlineRow } from '../../model/nav';
import type { NodeRec } from '../../store/db';
import { Menu, type MenuItem } from '../common/Menu';
import { ContextMenu } from '../common/ContextMenu';


const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg className="ico" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>{children}</svg>
);
/** A notebook (top level), a folder inside one, and a page: three clearly different shapes. */
export const NotebookIcon = () => <Svg><rect x="3" y="1.8" width="10" height="12.4" rx="1.6" /><path d="M6 1.8v12.4M8.2 5.2h3" /></Svg>;
/** The folder's or page's bookmark colour as a small dot (nothing when uncoloured). */
const ColourDot = ({ value }: { value: unknown }) => {
  const c = cssColor(value);
  return c ? <span className="bm-dot" style={{ background: c }} aria-hidden /> : null;
};
export const FolderIcon = () => <Svg><path d="M1.8 4.4a1 1 0 0 1 1-1h3.2l1.4 1.6h5.8a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z" /></Svg>;
export const PageIcon = () => <Svg><path d="M4 1.8h5.4L12.4 5v9.2H4z M9.2 1.8V5h3.2M6 8h4.4M6 10.6h4.4" /></Svg>;

export interface OutlineActions {
  selectPage: (page: NodeRec) => void;
  toggleFolder: (folder: NodeRec) => void;
  addPage: (folder: NodeRec) => void;
  addFolder: (parent: NodeRec) => void;
  rename: (folder: NodeRec) => void;
  remove: (folder: NodeRec) => void;
  print: (folder: NodeRec) => void;
  share: (folder: NodeRec) => void;
  /** Drop a dragged page onto a folder (move it in). */
  moveInto: (pageId: string, folder: NodeRec) => void;
  /** Drop a dragged page before/after another page (reorder, or move into that page's folder). */
  place: (pageId: string, target: NodeRec, pos: 'before' | 'after') => void;
  /** Drop a dragged notebook before/after another notebook (reorder the notebooks). */
  placeNotebook: (id: string, target: NodeRec, pos: 'before' | 'after') => void;
}

/** An in-place text box in the tree: Enter or clicking away saves, Escape cancels. Nothing pops up over the top. */
function NameInput({ initial = '', placeholder, onDone }: { initial?: string; placeholder: string; onDone: (name: string | null) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus();
    // On touch screens a fully selected box swallows taps (the cursor can't be placed), so start with the cursor at the end.
    if (window.matchMedia?.('(pointer: coarse)').matches) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
  }, []);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; onDone(v); };
  return (
    <input
      ref={box}
      className="name-input"
      defaultValue={initial}
      placeholder={placeholder}
      aria-label={placeholder}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(box.current?.value.trim() || null); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      }}
      onBlur={() => finish(box.current?.value.trim() || null)}
    />
  );
}

/** The library: every top-level folder, expandable to any depth, with pages inside. */
export function Outline({ rows, pageId, folderId, actions, menuFor, draft, onDraft, renamingId, onRename, foldersOnly }: {
  rows: OutlineRow[]; pageId?: string; folderId?: string; actions: OutlineActions; menuFor: (node: NodeRec) => MenuItem[];
  /** A new notebook (parentId null) or folder being named right now. */
  draft?: { parentId: string | null }; onDraft: (name: string | null) => void;
  renamingId?: string; onRename: (id: string, name: string | null) => void;
  /** Three-column layout: pages are listed in the middle column, so the library shows folders only (no page or "Add new page" rows). */
  foldersOnly?: boolean;
}) {
  const [ctx, setCtx] = useState<{ x: number; y: number; node: NodeRec }>();
  const openMenu = (e: React.MouseEvent, node: NodeRec) => { e.preventDefault(); e.stopPropagation(); setCtx({ x: e.clientX, y: e.clientY, node }); };
  const [drag, setDrag] = useState<{ id: string; notebook?: boolean; over?: { id: string; pos?: 'before' | 'after' } }>();

  return (
    <>
    {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={menuFor(ctx.node)} onClose={() => setCtx(undefined)} />}
    <ul className="outline" role="tree">
      {(() => {
        const parentRow = draft?.parentId ? rows.find((x) => x.node.id === draft.parentId) : undefined;
        const draftDepth = parentRow ? parentRow.depth + 1 : 0;
        const draftRow = draft && (
          <li key="__draft" className="folder-row draft" role="treeitem">
            <div className="folder-main" style={{ paddingLeft: `${0.5 + draftDepth * 1.1}rem` }}>
              <span className="twisty" aria-hidden>·</span>
              {draftDepth === 0 ? <NotebookIcon /> : <FolderIcon />}
              <NameInput placeholder={draftDepth === 0 ? 'Notebook name' : 'Folder name'} onDone={onDraft} />
            </div>
          </li>
        );
        // "Add new page" closes each open folder: it goes after the folder's last row (sub-folders come first, then pages).
        const addRow = (f: OutlineRow) => (
          <li key={`__add-${f.node.id}`} role="none">
            <button className="add-row" style={{ paddingLeft: `${0.5 + (f.depth + 1) * 1.1 + 1.35}rem` }} onClick={() => actions.addPage(f.node)}>＋ Add new page</button>
          </li>
        );
        const row = ({ kind, node, depth, open, empty, count }: OutlineRow) => {
        const pad = { paddingLeft: `${0.5 + depth * 1.1}rem` };
        if (kind === 'folder') {
          const selected = !pageId && folderId === node.id;
          const over = drag?.over?.id === node.id;
          return (
            <Fragment key={node.id}>
            <li
              role="treeitem"
              aria-expanded={open}
              className={`folder-row${depth === 0 ? ' top' : ''}${selected ? ' active' : ''}${over && !drag?.notebook ? ' drop' : ''}${over && drag?.notebook && drag.over?.pos ? ` drop-${drag.over.pos}` : ''}`}
              onContextMenu={(e) => openMenu(e, node)}
              // Notebooks can be dragged up and down to reorder them (only onto other notebooks).
              draggable={depth === 0 && renamingId !== node.id}
              onDragStart={(e) => {
                if (depth !== 0) return;
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', node.name);
                setDrag({ id: node.id, notebook: true });
              }}
              onDragEnd={() => setDrag(undefined)}
              onDragOver={(e) => {
                if (!drag || drag.id === node.id) return;
                if (drag.notebook) {
                  if (depth !== 0) return;
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  const pos = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
                  if (drag.over?.id !== node.id || drag.over.pos !== pos) setDrag({ ...drag, over: { id: node.id, pos } });
                  return;
                }
                e.preventDefault();
                if (drag.over?.id !== node.id) setDrag({ ...drag, over: { id: node.id } });
              }}
              onDragLeave={() => drag?.over?.id === node.id && setDrag({ ...drag, over: undefined })}
              onDrop={(e) => {
                e.preventDefault();
                const d = drag;
                setDrag(undefined);
                if (!d) return;
                if (d.notebook) { if (d.over?.pos && depth === 0) actions.placeNotebook(d.id, node, d.over.pos); }
                else actions.moveInto(d.id, node);
              }}
            >
              {renamingId === node.id ? (
                <div className="folder-main" style={pad}>
                  <span className="twisty" aria-hidden>{empty ? '·' : open ? '▾' : '▸'}</span>
                  {depth === 0 ? <NotebookIcon /> : <FolderIcon />}
                  <NameInput initial={node.name} placeholder={depth === 0 ? 'Notebook name' : 'Folder name'} onDone={(n) => onRename(node.id, n)} />
                </div>
              ) : (
              <button className="folder-main" style={pad} onClick={() => actions.toggleFolder(node)} onDoubleClick={() => actions.rename(node)} title={node.name}>
                <span className="twisty" aria-hidden>{empty ? '·' : open ? '▾' : '▸'}</span>
                {depth === 0 ? <NotebookIcon /> : <FolderIcon />}
                <span className="name">{node.name}</span>
                <ColourDot value={node.sidecar?.color} />
                {count ? <span className="count" title={`${count} page${count === 1 ? '' : 's'}`}>{count}</span> : null}
              </button>
              )}
              <span className="row-actions">
                <Menu
                  label="⋯"
                  caret={false}
                  fixed
                  title={`Actions for ${node.name}`}
                  items={menuFor(node)}
                />
              </span>
            </li>
            {draftRow && draft?.parentId === node.id ? draftRow : null}
            </Fragment>
          );
        }
        const over = drag?.over?.id === node.id ? drag.over : undefined;
        return (
          <li
            key={node.id}
            role="treeitem"
            draggable
            onContextMenu={(e) => openMenu(e, node)}
            className={over?.pos ? `drop-${over.pos}` : undefined}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.meta?.title ?? node.name); setDrag({ id: node.id }); }}
            onDragEnd={() => setDrag(undefined)}
            onDragOver={(e) => {
              if (!drag || drag.id === node.id || drag.notebook) return;
              e.preventDefault();
              const box = e.currentTarget.getBoundingClientRect();
              const pos = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
              if (drag.over?.id !== node.id || drag.over.pos !== pos) setDrag({ ...drag, over: { id: node.id, pos } });
            }}
            onDrop={(e) => {
              e.preventDefault();
              const d = drag;
              setDrag(undefined);
              if (d?.over?.pos) actions.place(d.id, node, d.over.pos);
            }}
          >
            <button className={`page-row${node.id === pageId ? ' active' : ''}`} style={pad} onClick={() => actions.selectPage(node)} title={node.meta?.title ?? node.name}>
              <PageIcon />
              <span className="name">{node.meta?.title ?? node.name}</span>
              <ColourDot value={node.meta?.color} />
              {node.dirty === 'create' || node.dirty === 'update' ? <span className="dot" title="Not synced yet" /> : null}
            </button>
          </li>
        );
        };
        // A folder holding only sub-folders gets no "Add new page" row (James: it isn't a place for pages); an empty one keeps it.
        const items: React.ReactNode[] = [];
        const openStack: { f: OutlineRow; pages: boolean; folders: boolean }[] = [];
        const close = () => {
          const { f, pages, folders } = openStack.pop()!;
          if (!foldersOnly && (pages || !folders)) items.push(addRow(f));
        };
        for (const r of rows) {
          if (foldersOnly && r.kind === 'page') continue;
          while (openStack.length && openStack[openStack.length - 1].f.depth >= r.depth) close();
          const parent = openStack[openStack.length - 1];
          if (parent) {
            if (r.kind === 'page') parent.pages = true;
            else parent.folders = true;
          }
          items.push(row(r));
          if (r.kind === 'folder' && r.open) openStack.push({ f: r, pages: false, folders: false });
        }
        while (openStack.length) close();
        if (draftRow && draft?.parentId === null) items.push(draftRow);
        return items;
      })()}
    </ul>
    </>
  );
}
