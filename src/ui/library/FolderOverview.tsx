import { useEffect, useState } from 'react';
import type { Workspace } from '../../auth/session';
import { pagesBelow } from '../../model/nav';
import { folderChildren, pagesOf, type Index } from '../../model/tree';
import { cssColor } from '../../model/colors';
import { firstImage, shortDate, snippetOf } from '../../model/overview';
import type { NodeRec } from '../../store/db';
import { ContextMenu } from '../common/ContextMenu';
import type { MenuItem } from '../common/Menu';
import { FolderIcon } from './Outline';
import { useBodies } from './PageList';

const MAX_PICTURES = 30;

/** A picture from the page's attachments, loaded when the card is shown (never re-encoded; the browser scales it). */
function Thumb({ ws, path, sectionId }: { ws: Workspace; path: string; sectionId: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let gone = false;
    let made: string | undefined;
    ws.attachments.get(path, sectionId).then((b) => {
      if (gone || !b || !b.type.startsWith('image/')) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    }).catch(() => { /* offline or missing: no picture */ });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [ws, path, sectionId]);
  return url ? <img className="card-pic" src={url} alt="" loading="lazy" /> : null;
}

/**
 * A folder at a glance: its folders, then its pages as cards (title, first lines, first picture, date, colour).
 * Shown when a folder is open and no page is.
 */
export function FolderOverview({ ws, ix, folder, onOpenPage, onOpenFolder, menuFor, onAddPage, onAddFolder }: {
  ws: Workspace;
  ix: Index;
  folder: NodeRec;
  onOpenPage: (page: NodeRec) => void;
  onOpenFolder: (folder: NodeRec) => void;
  menuFor: (node: NodeRec) => MenuItem[];
  onAddPage: () => void;
  onAddFolder: () => void;
}) {
  const folders = folderChildren(ix, folder);
  const pages = pagesOf(ix, folder);
  const ids = pages.map((p) => p.node.id);
  const bodies = useBodies(ws, ids);
  const [menu, setMenu] = useState<{ x: number; y: number; node: NodeRec }>();
  const ctx = (e: React.MouseEvent, node: NodeRec) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, node }); };
  const tint = (c?: string) => {
    const v = cssColor(c);
    return v ? ({ ['--tab' as string]: v } as React.CSSProperties) : undefined;
  };
  const onlyFolders = !pages.length && folders.length > 0;
  let pictures = 0;

  return (
    <div className="overview">
      <div className="overview-head">
        <h1>{folder.name}</h1>
        <span className="muted">
          {[folders.length ? `${folders.length} folder${folders.length === 1 ? '' : 's'}` : '', pages.length ? `${pages.length} page${pages.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty'}
        </span>
        <span className="grow" />
        {!onlyFolders && <button className="primary" onClick={onAddPage}>＋ Add page</button>}
        <button onClick={onAddFolder}>＋ Folder</button>
      </div>
      {folders.length > 0 && (
        <div className="cards folder-cards">
          {folders.map((f) => {
            const n = pagesBelow(ix, f).length;
            return (
              <button key={f.id} className={`card-item folder${tint(f.sidecar?.color) ? ' tinted' : ''}`} style={tint(f.sidecar?.color)} onClick={() => onOpenFolder(f)} onContextMenu={(e) => ctx(e, f)}>
                <FolderIcon />
                <span className="card-title">{f.name}</span>
                <span className="card-meta">{n} page{n === 1 ? '' : 's'}</span>
              </button>
            );
          })}
        </div>
      )}
      {pages.length > 0 && (
        <div className="cards page-cards">
          {pages.map(({ node: p, level }) => {
            const body = bodies?.get(p.id);
            const pic = body !== undefined && pictures < MAX_PICTURES ? firstImage(body) : undefined;
            if (pic) pictures++;
            const title = p.meta?.title ?? p.name.replace(/\.md$/, '');
            return (
              <button key={p.meta?.id ?? p.id} className={`card-item page${level ? ' sub' : ''}${tint(p.meta?.color) ? ' tinted' : ''}`} style={tint(p.meta?.color)}
                onClick={() => onOpenPage(p)} onContextMenu={(e) => ctx(e, p)}>
                {pic && <Thumb ws={ws} path={pic} sectionId={p.parentId} />}
                <span className="card-title">{title || 'Untitled'}</span>
                <span className="card-snippet">{body === undefined ? 'Not downloaded yet' : snippetOf(body) || 'Empty page'}</span>
                <span className="card-meta">{shortDate(p.meta?.modified)}</span>
              </button>
            );
          })}
        </div>
      )}
      {!folders.length && !pages.length && <p className="muted">Nothing here yet.</p>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.node)} onClose={() => setMenu(undefined)} />}
    </div>
  );
}
