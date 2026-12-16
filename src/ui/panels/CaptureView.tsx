import { friendlyError } from '../../model/friendly';
import { AppMark } from '../shell/AppMark';
import { APP_NAME } from '../../brand';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Workspace } from '../../auth/session';
import { clipToPage, type CaptureParams } from '../../capture/clip';

/** Opened by the bookmarklet, the Android share sheet or an iOS Shortcut: saves the clip to the Inbox, then offers to close. */
export function CaptureView({ ws, capture, onDone }: { ws: Workspace; capture: CaptureParams; onDone: () => void }) {
  const status = useSyncExternalStore((cb) => ws.engine.subscribe(cb), () => ws.engine.status);
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const started = useRef(false);

  // A device that has never synced does not know about the Inbox folder yet: wait, or we would create a second one.
  useEffect(() => {
    let live = true;
    void ws.db.getKv('changesToken').then((t) => live && setReady(!!t));
    return () => { live = false; };
  }, [ws, status.lastSync, status.state]);

  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    void (async () => {
      try {
        const clip = clipToPage(capture);
        const inbox = await ws.repo.inboxId();
        await ws.repo.createPageWith(inbox, clip);
        history.replaceState(null, '', '/'); // a reload must not save it twice
        setSaved(clip.title);
      } catch (e) {
        setError(friendlyError(e));
      }
    })();
  }, [ready, ws, capture]);

  const synced = !!saved && status.pending === 0 && status.state !== 'syncing';
  useEffect(() => {
    if (synced && window.opener) setTimeout(() => window.close(), 1200);
  }, [synced]);

  return (
    <main className="card" role="status">
      <h1 className="brand-title"><AppMark />{APP_NAME}</h1>
      {error && <p className="error">Couldn't save: {error}</p>}
      {!error && !ready && <p className="muted">Waiting for your notes to finish loading…</p>}
      {!error && ready && !saved && <p className="muted">Saving…</p>}
      {saved && (
        <>
          <p><strong>Saved to Inbox:</strong> {saved}</p>
          <p className="muted">
            {synced ? 'It is in Google Drive. You can close this window.' : status.state === 'offline' ? 'Offline. It will upload when you are back online.' : status.state === 'auth' ? 'Sign in to finish uploading.' : 'Uploading to Google Drive…'}
          </p>
        </>
      )}
      <button onClick={onDone}>Open {APP_NAME}</button>
    </main>
  );
}
