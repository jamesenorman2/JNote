import { friendlyError } from '../../model/friendly';
import { useCallback, useEffect, useState } from 'react';
import type { Workspace } from '../../auth/session';
import type { PrintablePage } from '../../export/print';
import type { ShareItem } from '../../store/share';
import { dialogs } from '../common/dialogs';

export function ShareView({ ws, title, what, collect, onClose }: {
  ws: Workspace; title: string; what: 'page' | 'folder'; collect: () => Promise<{ pages: PrintablePage[]; missing: number }>; onClose: () => void;
}) {
  const [items, setItems] = useState<ShareItem[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [made, setMade] = useState<{ item: ShareItem; skipped: string[]; missing: number }>();
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await ws.share.list());
    } catch (e) {
      setError(navigator.onLine ? friendlyError(e) : 'Sharing uses Drive, so it needs a connection.');
    }
  }, [ws]);
  useEffect(() => void load(), [load]);

  async function create() {
    setBusy(true); setError(undefined); setMade(undefined); setCopied(false);
    try {
      const { pages, missing } = await collect();
      const r = await ws.share.create(title, pages, (path, sectionId) => ws.attachments.get(path, sectionId));
      setMade({ ...r, missing });
      await load();
    } catch (e) {
      setError(navigator.onLine ? friendlyError(e) : 'Sharing uses Drive, so it needs a connection.');
    } finally {
      setBusy(false);
    }
  }

  async function stop(item: ShareItem) {
    if (!(await dialogs.confirm(`Stop sharing “${item.name}”? The link will stop working.`, { okLabel: 'Stop sharing', danger: true }))) return;
    setError(undefined);
    try {
      await ws.share.stop(item);
      if (made?.item.id === item.id) setMade(undefined);
      await load();
    } catch (e) {
      setError(friendlyError(e));
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      void dialogs.ask('Copy this link', link, 'Done');
    }
  }

  return (
    <div className="import">
      <header className="import-head">
        <h2>Share “{title}”</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">
        Makes a read-only copy of this {what} (pictures included) and a link. Anyone who has the link can read it, without signing in. It is a snapshot: later changes to your notes do not appear in it, so share again to update. You can stop sharing at any time below.
      </p>
      <div className="row"><button onClick={() => void create()} disabled={busy}>{busy ? 'Creating…' : 'Create share link'}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {made && (
        <div className="proposal">
          <strong>Link ready</strong>
          <p><a href={made.item.link} target="_blank" rel="noreferrer">{made.item.link}</a></p>
          <div className="row"><button onClick={() => void copy(made.item.link)}>{copied ? 'Copied' : 'Copy link'}</button></div>
          {made.missing > 0 && <p className="error">{made.missing} page(s) had not finished downloading to this device, so they are NOT in the shared copy. Wait for “Saved to Drive”, then share again.</p>}
          {made.skipped.length > 0 && <p className="muted">Not included (too large or not available on this device): {made.skipped.join(', ')}</p>}
        </div>
      )}
      <h3>Shared copies</h3>
      {!items && !error && <p className="muted">Reading from Drive…</p>}
      {items?.length === 0 && <p className="muted">Nothing is shared right now.</p>}
      {items?.map((it) => (
        <div key={it.id} className="binrow">
          <span><a href={it.link} target="_blank" rel="noreferrer">{it.name}</a><span className="muted"> · {(it.created ?? '').slice(0, 10)}</span></span>
          <span className="row">
            <button className="ghost" onClick={() => void copy(it.link)}>Copy link</button>
            <button className="ghost" onClick={() => void stop(it)}>Stop sharing</button>
          </span>
        </div>
      ))}
    </div>
  );
}
