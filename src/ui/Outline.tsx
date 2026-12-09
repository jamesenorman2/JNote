import { Fragment, useEffect, useRef, useState } from 'react';
import type { OutlineRow } from '../model/nav';
import type { NodeRec } from '../store/db';
import { Menu, type MenuItem } from './Menu';
import { ContextMenu } from './ContextMenu';


const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg className="ico" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>{children}</svg>
);
/** A notebook (top level), a folder inside one, and a page: three clearly different shapes. */
export const NotebookIcon = () => <Svg><rect x="3" y="1.8" width="10" height="12.4" rx="1.6" /><path d="M6 1.8v12.4M8.2 5.2h3" /></Svg>;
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
export function Outline({ rows, pageId, folderId, actions, menuFor, draft, onDraft, renamingId, onRename }: {
  rows: OutlineRow[]; pageId?: string; folderId?: string; actions: OutlineActions; menuFor: (node: NodeRec) => MenuItem[];
  /** A new notebook (parentId null) or folder being named right now. */
  draft?: { parentId: string | null }; onDraft: (name: string | null) => void;
  renamingId?: string; onRename: (id: string, name: string | null) => void;
}) {
  const [ctx, setCtx] = useState<{ x: number; y: number; node: NodeRec }>();
  const openMenu = (e: React.MouseEvent, node: NodeRec) => { e.preventDefault(); e.stopPropagation(); setCtx({ x: e.clientX, y: e.clientY, node }); };
  const [drag, setDrag] = useState<{ id: string; over?: { id: string; pos?: 'before' | 'after' } }>();

  return (
    <>
    {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={menuFor(ctx.node)} onClose={() => setCtx(undefined)} />}
    <ul className="outline" role="tree">
      {(() => {
        const draftAt = draft ? (draft.parentId === null ? rows.length : rows.findIndex((x) => x.node.id === draft.parentId) + 1) : -1;
        const draftDepth = draft ? (draft.parentId === null ? 0 : (rows[draftAt - 1]?.depth ?? 0) + 1) : 0;
        const draftRow = draft && (
          <li key="__draft" className="folder-row draft" role="treeitem">
            <div className="folder-main" style={{ paddingLeft: `${0.5 + draftDepth * 1.1}rem` }}>
              <span className="twisty" aria-hidden>·</span>
              {draftDepth === 0 ? <NotebookIcon /> : <FolderIcon />}
              <NameInput placeholder={draftDepth === 0 ? 'Notebook name' : 'Folder name'} onDone={onDraft} />
            </div>
          </li>
        );
        const items = rows.map(({ kind, node, depth, open, empty, count }) => {
        const pad = { paddingLeft: `${0.5 + depth * 1.1}rem` };
        if (kind === 'folder') {
          const selected = !pageId && folderId === node.id;
          const over = drag?.over?.id === node.id;
          return (
            <Fragment key={node.id}>
            <li
              role="treeitem"
              aria-expanded={open}
              className={`folder-row${depth === 0 ? ' top' : ''}${selected ? ' active' : ''}${over ? ' drop' : ''}`}
              onContextMenu={(e) => openMenu(e, node)}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                if (drag.over?.id !== node.id) setDrag({ ...drag, over: { id: node.id } });
              }}
              onDragLeave={() => drag?.over?.id === node.id && setDrag({ ...drag, over: undefined })}
              onDrop={(e) => {
                e.preventDefault();
                const id = drag?.id;
                setDrag(undefined);
                if (id) actions.moveInto(id, node);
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
            {open && (
              <li role="none">
                <button className="add-row" style={{ paddingLeft: `${0.5 + (depth + 1) * 1.1 + 1.35}rem` }} onClick={() => actions.addPage(node)}>＋ Add new page</button>
              </li>
            )}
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
              if (!drag || drag.id === node.id) return;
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
              {node.dirty === 'create' || node.dirty === 'update' ? <span className="dot" title="Not synced yet" /> : null}
            </button>
          </li>
        );
        });
        if (draftRow && draftAt >= 0) items.splice(draftAt, 0, draftRow);
        return items;
      })()}
    </ul>
    </>
  );
}
