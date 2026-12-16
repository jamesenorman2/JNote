import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { SyncStatus } from '../../sync/engine';
import type { Workspace } from '../../auth/session';
import type { NodeRec } from '../../store/db';
import { useAction } from '../common/useAction';

/** "just now", "4 min ago", "at 14:05", "on 3 Dec". */
export function ago(t: number | undefined, now = Date.now()): string {
  if (!t) return 'not yet';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const d = new Date(t);
  if (new Date(now).toDateString() === d.toDateString()) return `at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return `on ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

/** One status, always in the same place, in the same words: what a person needs to know at a glance. */
export function syncSummary(s: SyncStatus): { label: string; tone: 'ok' | 'busy' | 'warn' | 'bad'; detail: string } {
  const waiting = s.pending ? ` · ${s.pending} waiting` : '';
  if (s.state === 'auth') return { label: `Sign in to sync${waiting}`, tone: 'warn', detail: 'Your changes are saved on this device. Sign in to upload them to Google Drive.' };
  if (s.state === 'offline') return { label: `Offline${waiting}`, tone: 'warn', detail: 'You can keep working: changes are saved on this device and upload when you are back online.' };
  if (s.state === 'error') return { label: `Needs attention${waiting}`, tone: 'bad', detail: s.message ?? 'Syncing stopped. Your changes are safe on this device.' };
  if (s.loading > 0) return { label: `Downloading ${s.loading}…`, tone: 'busy', detail: `Fetching ${s.loading} page${s.loading === 1 ? '' : 's'} from Google Drive for offline use.` };
  if (s.state === 'syncing' || s.pending > 0) return { label: s.pending ? `Saving ${s.pending}…` : 'Syncing…', tone: 'busy', detail: 'Saved on this device, uploading to Google Drive.' };
  return { label: 'Saved', tone: 'ok', detail: 'Everything is saved in Google Drive.' };
}

export function SyncBadge({ status, onClick }: { status: SyncStatus; onClick: () => void }) {
  const sum = syncSummary(status);
  return (
    <button className={`badge sync ${sum.tone}`} onClick={onClick} title={`${sum.detail} Click for details.`} aria-haspopup="dialog">
      <span className="dot" aria-hidden="true" />
      {sum.label}
    </button>
  );
}

const CONFLICT = /\(conflict \d{4}-\d{2}-\d{2}/;
const titleOf = (n: NodeRec) => n.meta?.title ?? n.name.replace(/\.md$/, '');

export function SyncPanel({ ws, status, staysSignedIn, onSignIn, onOpenPage, onClose }: {
  ws: Workspace;
  status: SyncStatus;
  staysSignedIn: boolean | null;
  onSignIn: () => void;
  onOpenPage: (nodeId: string) => void;
  onClose: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 20_000); // keep "2 min ago" honest
    return () => clearInterval(t);
  }, []);
  const nodes = useLiveQuery(() => ws.db.nodes.toArray(), [ws]) ?? [];
  const waiting = nodes.filter((n) => (n.dirty || n.sidecarDirty) && n.name !== '.jnote');
  const conflicts = nodes.filter((n) => n.kind === 'page' && n.dirty !== 'trash' && CONFLICT.test(titleOf(n)));
  const [syncNow, syncing] = useAction(() => ws.engine.sync());
  const sum = syncSummary(status);
  const describe = (n: NodeRec) =>
    n.dirty === 'trash' ? `${titleOf(n)} (delete)` : n.dirty === 'create' ? `${titleOf(n)} (new)` : n.kind === 'folder' && !n.dirty ? `${n.name} (page order)` : titleOf(n);

  return (
    <div className="drop-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drop-panel sync-panel" role="dialog" aria-label="Sync status">
        <div className={`sync-head ${sum.tone}`}>
          <span className="dot" aria-hidden="true" />
          <div>
            <strong>{sum.label}</strong>
            <p className="muted">{sum.detail}</p>
          </div>
        </div>

        <dl className="sync-facts">
          <dt>Last synced</dt>
          <dd>{ago(status.lastSync)}</dd>
          <dt>Waiting to upload</dt>
          <dd>{status.pending || 'nothing'}</dd>
          {status.loading > 0 && (<><dt>Downloading</dt><dd>{status.loading} page{status.loading === 1 ? '' : 's'}</dd></>)}
          <dt>Google sign-in</dt>
          <dd>{staysSignedIn ? 'Stays signed in' : 'Renews about every hour'}</dd>
        </dl>

        {waiting.length > 0 && (
          <section>
            <h4>Waiting to upload</h4>
            <ul className="sync-list">
              {waiting.slice(0, 8).map((n) => (
                <li key={n.id}>{n.kind === 'page' && n.dirty !== 'trash' ? <button className="link" onClick={() => onOpenPage(n.id)}>{describe(n)}</button> : describe(n)}</li>
              ))}
              {waiting.length > 8 && <li className="muted">and {waiting.length - 8} more</li>}
            </ul>
          </section>
        )}

        {conflicts.length > 0 && (
          <section>
            <h4>Conflict copies to check ({conflicts.length})</h4>
            <p className="muted small">The same lines were changed on two devices, so both versions were kept. Compare each copy with the original, then delete the one you don't need.</p>
            <ul className="sync-list">
              {conflicts.slice(0, 8).map((n) => (
                <li key={n.id}><button className="link" onClick={() => onOpenPage(n.id)}>{titleOf(n)}</button></li>
              ))}
            </ul>
          </section>
        )}

        {status.lastError && (
          <section>
            <h4>Last problem · {ago(status.lastError.at)}</h4>
            <p>{status.lastError.message}</p>
            <details className="small muted">
              <summary>Technical details</summary>
              <code>{status.lastError.technical}</code>
            </details>
          </section>
        )}

        {status.log.length > 0 && (
          <section>
            <h4>Recent activity</h4>
            <ul className="sync-log">
              {[...status.log].reverse().slice(0, 8).map((e, i) => (
                <li key={i} className={e.kind}><span className="muted">{ago(e.at)}</span> {e.text}</li>
              ))}
            </ul>
          </section>
        )}

        <div className="row sync-actions">
          {status.state === 'auth' && <button className="primary" onClick={onSignIn}>Sign in to sync</button>}
          <button className={status.state === 'auth' ? '' : 'primary'} disabled={syncing} onClick={() => void syncNow()}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          <span className="grow" />
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
