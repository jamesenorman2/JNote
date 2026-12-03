import { useMemo, useState } from 'react';
import type { Index } from '../model/tree';
import { pathTo } from '../model/tree';

/** Pick a folder to move a page into. Lists every notebook, section group and section as a path. */
export function MoveDialog({ ix, currentFolderId, onPick, onClose }: { ix: Index; currentFolderId: string; onPick: (folderId: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const folders = useMemo(
    () =>
      [...ix.byId.values()]
        .filter((n) => n.kind === 'folder' && n.id !== ix.rootId && n.dirty !== 'trash')
        .map((n) => ({ id: n.id, path: pathTo(ix, n.id).map((p) => p.name).join(' / ') }))
        .filter((f) => !f.path.startsWith('.jnote'))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [ix],
  );
  const shown = folders.filter((f) => f.path.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="overlay">
      <div className="import">
        <header className="import-head">
          <h2>Move page to…</h2>
          <button className="ghost" onClick={onClose}>Cancel</button>
        </header>
        <input className="searchbox" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Filter folders" />
        <ul className="plain">
          {shown.map((f) => (
            <li key={f.id}>
              <button className="hit" disabled={f.id === currentFolderId} onClick={() => onPick(f.id)}>
                {f.path}
                {f.id === currentFolderId && <span className="muted"> · current</span>}
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="muted">No matching folders.</li>}
        </ul>
      </div>
    </div>
  );
}
