/**
 * Google sign-in using Google Identity Services (token model).
 * Tokens last about an hour. When the server sign-in is set up (api/_auth.ts), fresh tokens come quietly from
 * /api/auth/token for months; otherwise a new one needs Google's popup.
 */

// Full Drive access: JNote must see files created outside the app (e.g. by Claude). See BRIEF §11.1.
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

const GSI_SRC = 'https://accounts.google.com/gsi/client';
const SIGNED_IN_HINT = 'jnote.signedIn';
const TOKEN_KEY = 'jnote.token';
const SIGN_IN_TIMEOUT_MS = 90_000;
/** '1' once /api/auth answered as set up (signed in or not), '0' when it is not there (popup sign-in only). */
const SERVER_KEY = 'jnote.authServer';
/** When the server sign-in last came back as failed (e.g. an out-of-date client secret): use the popup for a while. */
const SERVER_FAILED_KEY = 'jnote.authServerFailed';
const SERVER_FAILED_MS = 60 * 60_000;

/** What the server sign-in (api/_auth.ts) said: a token, "sign in first", or not available at all. */
type ServerAnswer = { token: string; expiresIn: number } | 'signin' | 'unavailable';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string; login_hint?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (r: TokenResponse) => void;
            error_callback?: (e: { type: string; message?: string }) => void;
          }): TokenClient;
          revoke(token: string, done: () => void): void;
        };
      };
    };
  }
}

let scriptPromise: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  scriptPromise ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = GSI_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('Could not load Google sign-in. Check your connection.'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export class GoogleAuth {
  private client: TokenClient | null = null;
  private token: string | null = null;
  private expiresAt = 0;
  private pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;

  constructor(private readonly clientId: string) {
    // Survive a page refresh: Google only issues a new token through a popup, which browsers block without a click.
    try {
      const saved = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as { t?: string; exp?: number } | null;
      if (saved?.t && typeof saved.exp === 'number' && saved.exp > Date.now()) {
        this.token = saved.t;
        this.expiresAt = saved.exp;
      }
    } catch { /* ignore a corrupt entry */ }
  }

  /** Is the server sign-in (stays signed in for months) known to be set up? null = not asked yet. */
  get usesServer(): boolean | null {
    const v = localStorage.getItem(SERVER_KEY);
    return v === null ? null : v === '1';
  }

  /** Google's page came back but our server could not finish: the next sign-ins use the popup instead of looping. */
  noteServerFailed(): void {
    localStorage.setItem(SERVER_FAILED_KEY, String(Date.now()));
  }
  private get serverFailedLately(): boolean {
    const age = Date.now() - Number(localStorage.getItem(SERVER_FAILED_KEY) ?? 0);
    return age >= 0 && age < SERVER_FAILED_MS;
  }

  private keep(token: string, expiresInSec: number): string {
    this.token = token;
    this.expiresAt = Date.now() + expiresInSec * 1000;
    localStorage.setItem(SIGNED_IN_HINT, '1');
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ t: this.token, exp: this.expiresAt }));
    return token;
  }

  private serverAsk: Promise<ServerAnswer> | null = null;
  /** Ask our own server for a fresh token (it holds Google's long-lived refresh token in an HttpOnly cookie). */
  private fromServer(): Promise<ServerAnswer> {
    this.serverAsk ??= (async (): Promise<ServerAnswer> => {
      try {
        const r = await fetch('/api/auth/token', { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } });
        const body = (await r.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string } | null;
        if (r.ok && body?.access_token) {
          localStorage.setItem(SERVER_KEY, '1');
          return { token: body.access_token, expiresIn: body.expires_in ?? 3600 };
        }
        if (r.status === 401 && body?.error === 'signin') {
          localStorage.setItem(SERVER_KEY, '1');
          return 'signin';
        }
        if (r.status === 404 || r.status === 405 || !body) localStorage.setItem(SERVER_KEY, '0');
        else if (this.usesServer) throw new TypeError('Google is not answering just now'); // retried like being offline
        return 'unavailable';
      } catch (e) {
        if (e instanceof TypeError) throw new TypeError('offline'); // network down: sync shows "offline", not "sign in"
        throw e;
      } finally {
        this.serverAsk = null;
      }
    })();
    return this.serverAsk;
  }

  /** Load Google's script ahead of time so a later sign-in can open its popup straight from a click. */
  preload(): void {
    void this.ensureClient().catch(() => {});
  }

  /** True if the user signed in on this device before (used to show "Continue" rather than "Sign in"). */
  get hasSignedInBefore(): boolean {
    return localStorage.getItem(SIGNED_IN_HINT) === '1';
  }

  private async ensureClient(): Promise<TokenClient> {
    if (this.client) return this.client;
    await loadGsi();
    this.client = window.google!.accounts.oauth2.initTokenClient({
      client_id: this.clientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        const p = this.pending;
        this.pending = null;
        if (!p) return;
        if (r.error || !r.access_token) {
          p.reject(new Error(r.error_description || r.error || 'Sign-in failed'));
          return;
        }
        p.resolve(this.keep(r.access_token, r.expires_in ?? 3600));
      },
      error_callback: (e) => {
        const p = this.pending;
        this.pending = null;
        p?.reject(new Error(e.type === 'popup_closed' ? 'Sign-in window was closed' : e.message || e.type));
      },
    });
    return this.client;
  }

  private async request(prompt: '' | 'consent' | 'select_account'): Promise<string> {
    const client = await this.ensureClient();
    if (this.pending) this.pending.reject(new Error('Superseded by a newer sign-in request'));
    return new Promise<string>((resolve, reject) => {
      // Google's window can vanish without any answer (blocked, or lost when an installed phone app switches away).
      // Never wait for ever: sync would stay stuck behind this request until the app was closed.
      const timer = setTimeout(() => {
        if (this.pending?.reject !== fail) return;
        this.pending = null;
        fail(new Error('Google sign-in did not answer. Tap "Sign in to sync" to try again.'));
      }, SIGN_IN_TIMEOUT_MS);
      const done = (t: string) => { clearTimeout(timer); resolve(t); };
      const fail = (e: Error) => { clearTimeout(timer); reject(e); };
      this.pending = { resolve: done, reject: fail };
      client.requestAccessToken({ prompt });
    });
  }

  /**
   * Interactive sign-in; call from a click handler so a popup isn't blocked. With the server sign-in set up this first
   * tries for a token quietly, and otherwise goes to Google's sign-in PAGE (the promise then never settles: the page
   * unloads and comes back at /?signin=ok). Without it, Google's popup as before (tokens last an hour).
   */
  async signIn(): Promise<string> {
    const answer = await this.fromServer().catch(() => 'unavailable' as const);
    if (typeof answer === 'object') return this.keep(answer.token, answer.expiresIn);
    if (answer === 'signin' && !this.serverFailedLately) {
      this.redirectToGoogle();
      return new Promise<string>(() => {});
    }
    return this.request(this.hasSignedInBefore ? '' : 'consent');
  }

  /** Full-page sign-in through our server (works in installed phone apps, where popups get lost). */
  redirectToGoogle(): void {
    location.assign('/api/auth/start');
  }

  /**
   * A valid access token. With the server sign-in this never needs the user. Otherwise a new one needs Google's window,
   * which browsers (phones especially) only allow straight after a tap or key press: without one, fail at once so sync
   * shows "Sign in to sync" and the next tap signs in.
   */
  getToken = async (): Promise<string> => {
    if (this.token && Date.now() < this.expiresAt - 60_000) return this.token;
    if (this.usesServer !== false) {
      const answer = await this.fromServer();
      if (typeof answer === 'object') return this.keep(answer.token, answer.expiresIn);
      if (answer === 'signin') throw new Error('Sign in again to keep syncing');
    }
    const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (activation && !activation.isActive) throw new Error('Sign in again to keep syncing');
    return this.request('');
  };

  signOut(): void {
    if (this.token) window.google?.accounts.oauth2.revoke(this.token, () => {});
    if (this.usesServer) void fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    this.token = null;
    this.expiresAt = 0;
    localStorage.removeItem(SIGNED_IN_HINT);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SERVER_KEY);
  }
}
