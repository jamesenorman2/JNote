import { friendlyError } from '../../model/friendly';
import { useCallback, useEffect, useState } from 'react';
import { Skeleton } from '../common/Skeleton';
import type { Workspace } from '../../auth/session';
import type { BinItem } from '../../model/bin';
import { dialogs } from '../common/dialogs';

export function BinView({ ws, onClose }: { ws: Workspace; onClose: () => void }) {
  const [items, setItems] = useState<BinItem[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setItems(await ws.bin.list());
    } catch (e) {
      setItems(undefined);
      setError(navigator.onLine ? friendlyError(e) : 'The Bin is read from Drive, so it needs a connection.');
    }
  }, [ws]);
  useEffect(() => void load(), [load]);

  async function act(item: BinItem, what: 'restore' | 'purge') {
    if (what === 'purge' && !(await dialogs.confirm(`Remove “${item.name}” from the Bin? It goes to Drive's own bin, where it stays for 30 days.`, { okLabel: 'Remove', danger: true }))) return;
    setBusy(item.id);
    setError(undefined);
    try {
      if (what === 'restore') await ws.bin.restore(item, ws.rootId);
      else await ws.bin.purge(item);
      await load();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="import">
      <header className="import-head">
        <h2>Bin</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">Deleted pages and sections are kept here until you remove them. Items never synced from this device are not kept.</p>
      {error && <p className="error">{error}</p>}
      {!items && !error && <Skeleton lines={5} />}
      {items?.length === 0 && <p className="muted">The Bin is empty.</p>}
      <ul className="plain">
        {items?.map((i) => (
          <li key={i.id} className="binrow">
            <div>
              <strong>{i.name}</strong> <span className="muted">({i.kind === 'page' ? 'page' : 'section / notebook'})</span>
              <div className="muted">
                {i.fromPath ? `from ${i.fromPath}` : 'original location unknown'}
                {i.deletedAt ? ` · deleted ${new Date(i.deletedAt).toLocaleString()}` : ''}
              </div>
            </div>
            <div>
              <button onClick={() => void act(i, 'restore')} disabled={busy === i.id}>Restore</button>{' '}
              <button className="ghost" onClick={() => void act(i, 'purge')} disabled={busy === i.id}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
