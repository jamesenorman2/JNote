import { useEffect, useMemo, useRef, useState } from 'react';
import { config } from '../config';
import { ensureJNoteRoot } from '../drive/bootstrap';
import { closeWorkspace, createSession, openWorkspace, savedRootId, type Session, type Workspace } from '../auth/session';
import { WorkspaceView } from './Workspace';
import { CaptureView } from './CaptureView';
import { parseCapture, type CaptureParams } from '../capture/clip';
import { dialogs } from './dialogs';

export function App() {
  if (!config.googleClientId) {
    return (
      <main className="card">
        <h1>JNote</h1>
        <p>
          Google sign-in isn't configured yet. Set <code>VITE_GOOGLE_CLIENT_ID</code> (see <code>docs/SETUP-GOOGLE.md</code>).
        </p>
      </main>
    );
  }
  return <Connected clientId={config.googleClientId} />;
}

function Connected({ clientId }: { clientId: string }) {
  const session = useMemo<Session>(() => createSession(clientId), [clientId]);
  const [ws, setWs] = useState<Workspace | null>(() => {
    // Returning user: open straight from the offline copy. Sign-in happens quietly in the background.
    const id = savedRootId();
    return id ? openWorkspace(session, id) : null;
  });
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  // Opened from a bookmarklet / share sheet: the clip is saved once the workspace is open.
  const [capture, setCapture] = useState<CaptureParams | null>(() => parseCapture(location.pathname, location.search));
  const wsRef = useRef(ws);
  wsRef.current = ws;

  useEffect(() => () => { wsRef.current?.engine.stop(); wsRef.current?.search.stop(); }, []);

  async function connect() {
    setState({ busy: true });
    try {
      await session.auth.signIn();
      const boot = await ensureJNoteRoot(session.drive, config.location);
      setWs(openWorkspace(session, boot.root.id));
      setState({ busy: false });
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    }
  }

  async function signOut() {
    if (!ws) return;
    const waiting = ws.engine.status.pending;
    const msg = waiting
      ? `${waiting} change(s) have not synced yet and will be LOST if you sign out. Sign out anyway?`
      : 'Signing out removes the offline copy of your notes from this device (your notes stay safe in Drive). Continue?';
    if (!(await dialogs.confirm(msg, { okLabel: 'Sign out', danger: true }))) return;
    await closeWorkspace(ws, session);
    setWs(null);
  }

  if (!ws) {
    return (
      <main className="card">
        <h1>JNote</h1>
        <p className="muted">
          Your notebooks, stored in Google Drive under{' '}
          <strong>
            {config.location.parentFolder}/{config.location.folder}
          </strong>
          .
        </p>
        <button onClick={connect} disabled={state.busy}>
          {state.busy ? 'Connecting…' : session.auth.hasSignedInBefore ? 'Continue with Google' : 'Sign in with Google'}
        </button>
        {state.error && <p className="error">{state.error}</p>}
      </main>
    );
  }
  if (capture) return <CaptureView ws={ws} capture={capture} onDone={() => { history.replaceState(null, '', '/'); setCapture(null); }} />;
  return <WorkspaceView ws={ws} session={session} onSignOut={signOut} />;
}
