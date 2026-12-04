import { useState } from 'react';
import type { OutlineRow } from '../model/nav';
import type { NodeRec } from '../store/db';
import { Menu } from './Menu';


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

/** The library: every top-level folder, expandable to any depth, with pages inside. */
export function Outline({ rows, pageId, folderId, actions }: { rows: OutlineRow[]; pageId?: string; folderId?: string; actions: OutlineActions }) {
  const [drag, setDrag] = useState<{ id: string; over?: { id: string; pos?: 'before' | 'after' } }>();

  return (
    <ul className="outline" role="tree">
      {rows.map(({ kind, node, depth, open, empty, count }) => {
        const pad = { paddingLeft: `${0.5 + depth * 1.1}rem` };
        if (kind === 'folder') {
          const selected = !pageId && folderId === node.id;
          const over = drag?.over?.id === node.id;
          return (
            <li
              key={node.id}
              role="treeitem"
              aria-expanded={open}
              className={`folder-row${depth === 0 ? ' top' : ''}${selected ? ' active' : ''}${over ? ' drop' : ''}`}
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
              <button className="folder-main" style={pad} onClick={() => actions.toggleFolder(node)} onDoubleClick={() => actions.rename(node)} title={node.name}>
                <span className="twisty" aria-hidden>{empty ? '·' : open ? '▾' : '▸'}</span>
                {depth === 0 ? <NotebookIcon /> : <FolderIcon />}
                <span className="name">{node.name}</span>
                {count ? <span className="count" title={`${count} page${count === 1 ? '' : 's'}`}>{count}</span> : null}
              </button>
              <span className="row-actions">
                <Menu
                  label="⋯"
                  caret={false}
                  fixed
                  title={`Actions for ${node.name}`}
                  items={[
                    { label: depth === 0 ? 'New page in this notebook' : 'New page in this folder', onClick: () => actions.addPage(node) },
                    { label: depth === 0 ? 'New folder in this notebook' : 'New folder in this folder', onClick: () => actions.addFolder(node) },
                    'sep',
                    { label: depth === 0 ? 'Rename notebook' : 'Rename folder', onClick: () => actions.rename(node) },
                    { label: depth === 0 ? 'Print notebook or save as PDF' : 'Print folder or save as PDF', onClick: () => actions.print(node) },
                    { label: depth === 0 ? 'Share notebook as a link' : 'Share folder as a link', onClick: () => actions.share(node) },
                    'sep',
                    { label: depth === 0 ? 'Delete notebook…' : 'Delete folder…', danger: true, onClick: () => actions.remove(node) },
                  ]}
                />
              </span>
            </li>
          );
        }
        const over = drag?.over?.id === node.id ? drag.over : undefined;
        return (
          <li
            key={node.id}
            role="treeitem"
            draggable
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
      })}
    </ul>
  );
}
