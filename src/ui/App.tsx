import { useMemo, useState } from 'react';
import { GoogleAuth } from '../auth/google';
import { DriveClient, FOLDER_MIME, type DriveFile } from '../drive/client';
import { ensureJNoteRoot } from '../drive/bootstrap';
import { config } from '../config';

type State =
  | { kind: 'signed-out'; error?: string }
  | { kind: 'connecting' }
  | {
      kind: 'ready';
      user: { displayName: string; emailAddress: string };
      created: string[];
      trail: DriveFile[]; // breadcrumb: [JNote root, ...subfolders]
      items: DriveFile[];
      loading: boolean;
      error?: string;
    };

export function App() {
  if (!config.googleClientId) return <SetupNeeded />;
  return <Connected clientId={config.googleClientId} />;
}

function SetupNeeded() {
  return (
    <main className="card">
      <h1>JNote</h1>
      <p>
        Google sign-in isn't configured yet. Set <code>VITE_GOOGLE_CLIENT_ID</code> (see{' '}
        <code>docs/SETUP-GOOGLE.md</code>) and restart the app.
      </p>
    </main>
  );
}

function Connected({ clientId }: { clientId: string }) {
  const auth = useMemo(() => new GoogleAuth(clientId), [clientId]);
  const drive = useMemo(() => new DriveClient(auth.getToken), [auth]);
  const [state, setState] = useState<State>({ kind: 'signed-out' });

  async function connect() {
    setState({ kind: 'connecting' });
    try {
      await auth.signIn();
      const user = await drive.about();
      const boot = await ensureJNoteRoot(drive, config.location);
      const items = await drive.listChildren(boot.root.id);
      setState({ kind: 'ready', user, created: boot.created, trail: [boot.root], items, loading: false });
    } catch (e) {
      setState({ kind: 'signed-out', error: (e as Error).message });
    }
  }

  async function open(trail: DriveFile[]) {
    if (state.kind !== 'ready') return;
    setState({ ...state, trail, loading: true, error: undefined });
    try {
      const items = await drive.listChildren(trail[trail.length - 1].id);
      setState((s) => (s.kind === 'ready' ? { ...s, items, loading: false } : s));
    } catch (e) {
      setState((s) => (s.kind === 'ready' ? { ...s, loading: false, error: (e as Error).message } : s));
    }
  }

  function signOut() {
    auth.signOut();
    setState({ kind: 'signed-out' });
  }

  if (state.kind !== 'ready') {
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
        <button onClick={connect} disabled={state.kind === 'connecting'}>
          {state.kind === 'connecting'
            ? 'Connecting…'
            : auth.hasSignedInBefore
              ? 'Continue with Google'
              : 'Sign in with Google'}
        </button>
        {state.kind === 'signed-out' && state.error && <p className="error">{state.error}</p>}
      </main>
    );
  }

  const { user, created, trail, items, loading, error } = state;
  return (
    <div className="shell">
      <header>
        <span className="brand">JNote</span>
        <span className="muted user" title={user.emailAddress}>
          {user.displayName}
        </span>
        <button className="link" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main className="panel">
        {created.length > 0 && (
          <div className="notice">
            Set up in Drive: {created.join(', ')}
          </div>
        )}
        <nav className="crumbs">
          <span className="muted">{config.location.parentFolder} / </span>
          {trail.map((f, i) => (
            <span key={f.id}>
              {i > 0 && <span className="muted"> / </span>}
              <button className="link" onClick={() => open(trail.slice(0, i + 1))} disabled={i === trail.length - 1}>
                {f.name}
              </button>
            </span>
          ))}
        </nav>
        {error && <p className="error">{error}</p>}
        {loading ? (
          <p className="muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="muted">This folder is empty.</p>
        ) : (
          <ul className="files">
            {items.map((f) => {
              const isFolder = f.mimeType === FOLDER_MIME;
              return (
                <li key={f.id}>
                  <span className="icon">{isFolder ? '📁' : '📄'}</span>
                  {isFolder ? (
                    <button className="link name" onClick={() => open([...trail, f])}>
                      {f.name}
                    </button>
                  ) : (
                    <a className="name" href={f.webViewLink} target="_blank" rel="noreferrer">
                      {f.name}
                    </a>
                  )}
                  <span className="muted date">
                    {f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString() : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="muted foot">Phase 0: connection check. Notebooks and the editor arrive in Phase 1.</p>
      </main>
    </div>
  );
}
