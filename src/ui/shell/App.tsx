import { friendlyError } from '../../model/friendly';
import { AppMark } from './AppMark';
import { APP_NAME } from '../../brand';
import { useEffect, useMemo, useRef, useState } from 'react';
import { config } from '../../config';
import { ensureJNoteRoot } from '../../drive/bootstrap';
import { closeWorkspace, createSession, openWorkspace, savedRootId, type Session, type Workspace } from '../../auth/session';
import { WorkspaceView } from './Workspace';
import { CaptureView } from '../panels/CaptureView';
import { parseCapture, type CaptureParams } from '../../capture/clip';
import { dialogs } from '../common/dialogs';
import { rememberGoto } from '../../links/address';

const SIGNIN_PROBLEMS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'That sign-in took too long or was opened twice. Please try again.',
  failed: 'Google did not accept the sign-in. Please try again: this time it uses a pop-up window.',
  'no-refresh': `Google did not give ${APP_NAME} lasting access. Remove ${APP_NAME} under myaccount.google.com → Security → Third-party access, then sign in again.`,
  'wrong-account': 'That Google account is not allowed to use this app.',
};

rememberGoto(); // before anything tidies the address or leaves for Google's sign-in

export function App() {
  if (!config.googleClientId) {
    return (
      <main className="card">
        <h1 className="brand-title"><AppMark />{APP_NAME}</h1>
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
  // Back from Google's sign-in page (api/auth/callback): tidy the address, then carry on connecting or report why not.
  const [returned] = useState(() => {
    const r = new URLSearchParams(location.search).get('signin');
    if (r) history.replaceState(null, '', location.pathname);
    return r;
  });
  useEffect(() => {
    if (!returned) return;
    if (returned === 'ok') {
      if (ws) void ws.engine.sync();
      else void connect();
      return;
    }
    if (returned === 'failed') session.auth.noteServerFailed();
    setState({ busy: false, error: SIGNIN_PROBLEMS[returned] ?? 'Google sign-in did not finish. Please try again.' });
  }, [returned]);

  useEffect(() => () => { wsRef.current?.engine.stop(); wsRef.current?.search.stop(); }, []);

  async function connect() {
    setState({ busy: true });
    try {
      await session.auth.signIn();
      const boot = await ensureJNoteRoot(session.drive, config.location);
      setWs(openWorkspace(session, boot.root.id));
      setState({ busy: false });
    } catch (e) {
      setState({ busy: false, error: friendlyError(e) });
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
        <h1 className="brand-title"><AppMark />{APP_NAME}</h1>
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
