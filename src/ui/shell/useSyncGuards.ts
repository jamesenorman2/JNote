import { useEffect } from 'react';
import type { Session, Workspace } from '../../auth/session';
import type { SyncStatus } from '../../sync/engine';

/**
 * Keeps sync healthy around sign-in and closing the tab:
 * - warms up Google sign-in;
 * - warns before closing while changes have not reached Drive yet (they are safe on this device, but not elsewhere);
 * - without the server sign-in, a new token needs Google's popup, which browsers only allow from a click or key press,
 *   so while sync waits for sign-in the next interaction anywhere retries it.
 */
export function useSyncGuards(ws: Workspace, session: Session, status: SyncStatus): void {
  useEffect(() => session.auth.preload(), [session]);

  useEffect(() => {
    if (!status.pending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status.pending]);

  const needsAuth = status.state === 'auth';
  useEffect(() => {
    // With the server sign-in, signing in again is a trip to Google's page: only from the "Sign in to sync" button, never a stray tap.
    if (!needsAuth || session.auth.usesServer) return;
    let tried = false;
    const retry = () => {
      if (tried) return;
      tried = true;
      // If Google's window fails or is closed, the next tap tries again (it used to give up until the app was reopened).
      session.auth.signIn().then(() => ws.engine.sync()).catch(() => { tried = false; arm(); });
    };
    const arm = () => {
      window.addEventListener('pointerdown', retry, { once: true, capture: true });
      window.addEventListener('keydown', retry, { once: true, capture: true });
    };
    arm();
    return () => {
      window.removeEventListener('pointerdown', retry, true);
      window.removeEventListener('keydown', retry, true);
    };
  }, [needsAuth, session, ws]);
}
