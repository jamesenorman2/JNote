import { useState } from 'react';
import type { OutlineRow } from '../model/nav';
import type { NodeRec } from '../store/db';
import { Menu } from './Menu';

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
      {rows.map(({ kind, node, depth, open, empty }) => {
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
                <span className="name">{node.name}</span>
              </button>
              <span className="row-actions">
                <Menu
                  label="⋯"
                  caret={false}
                  fixed
                  title={`Actions for ${node.name}`}
                  items={[
                    { label: 'New page here', onClick: () => actions.addPage(node) },
                    { label: 'New folder here', onClick: () => actions.addFolder(node) },
                    'sep',
                    { label: 'Rename folder', onClick: () => actions.rename(node) },
                    { label: 'Print folder or save as PDF', onClick: () => actions.print(node) },
                    { label: 'Share folder as a link', onClick: () => actions.share(node) },
                    'sep',
                    { label: 'Delete folder…', danger: true, onClick: () => actions.remove(node) },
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
              <span className="name">{node.meta?.title ?? node.name}</span>
              {node.dirty === 'create' || node.dirty === 'update' ? <span className="dot" title="Not synced yet" /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
