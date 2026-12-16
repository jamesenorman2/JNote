import { friendlyError } from '../../model/friendly';
import { useCallback, useEffect, useState } from 'react';
import { Skeleton } from '../common/Skeleton';
import type { Workspace } from '../../auth/session';
import type { Version } from '../../store/history';
import { dialogs } from '../common/dialogs';

export function HistoryView({ ws, pageId, onClose }: { ws: Workspace; pageId: string; onClose: () => void }) {
  const [versions, setVersions] = useState<Version[]>();
  const [sel, setSel] = useState<Version>();
  const [preview, setPreview] = useState<{ title?: string; body: string }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setVersions(await ws.history.list(pageId));
    } catch (e) {
      setError(navigator.onLine ? friendlyError(e) : 'History is kept in Drive, so it needs a connection.');
    }
  }, [ws, pageId]);
  useEffect(() => void load(), [load]);

  async function pick(v: Version) {
    setSel(v);
    setPreview(undefined);
    try {
      setPreview(await ws.history.preview(pageId, v));
    } catch (e) {
      setError(friendlyError(e));
    }
  }

  async function run(fn: () => Promise<void>, after?: () => void) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      after?.();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import">
      <header className="import-head">
        <h2>Page history</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">Versions are kept by Google Drive. Drive removes old ones after about 30 days unless you choose “Keep forever”.</p>
      {error && <p className="error">{error}</p>}
      {!versions && !error && <Skeleton lines={5} />}
      <ul className="plain">
        {versions?.map((v) => (
          <li key={v.id}>
            <button className={`hit${sel?.id === v.id ? ' on' : ''}`} onClick={() => void pick(v)}>
              {new Date(v.modifiedTime).toLocaleString()}
              {v.current && <span className="muted"> · latest</span>}
              {v.keepForever && <span className="muted"> · kept forever</span>}
              {v.lastModifyingUser?.displayName && <span className="muted"> · {v.lastModifyingUser.displayName}</span>}
            </button>
          </li>
        ))}
      </ul>
      {sel && (
        <section>
          <h3>{preview?.title ?? 'Preview'}</h3>
          <pre className="report">{preview ? preview.body || '(empty page)' : 'Loading…'}</pre>
          <button
            disabled={busy || !preview || sel.current}
            onClick={async () => {
              if (await dialogs.confirm('Replace the page with this version? The current text stays in the history, so you can switch back.', { okLabel: 'Restore' }))
                void run(() => ws.history.restore(pageId, sel), onClose);
            }}
          >
            Restore this version
          </button>{' '}
          <button className="ghost" disabled={busy} onClick={() => void run(() => ws.history.setKeep(pageId, sel, !sel.keepForever), () => void load())}>
            {sel.keepForever ? 'Stop keeping forever' : 'Keep forever'}
          </button>
        </section>
      )}
    </div>
  );
}
