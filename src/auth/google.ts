/**
 * Google sign-in using Google Identity Services (token model).
 * Tokens last about an hour; getToken() silently requests a fresh one when needed.
 */

// Full Drive access: JNote must see files created outside the app (e.g. by Claude). See BRIEF §11.1.
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

const GSI_SRC = 'https://accounts.google.com/gsi/client';
const SIGNED_IN_HINT = 'jnote.signedIn';
const TOKEN_KEY = 'jnote.token';
const SIGN_IN_TIMEOUT_MS = 90_000;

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
        this.token = r.access_token;
        this.expiresAt = Date.now() + (r.expires_in ?? 3600) * 1000;
        localStorage.setItem(SIGNED_IN_HINT, '1');
        localStorage.setItem(TOKEN_KEY, JSON.stringify({ t: this.token, exp: this.expiresAt }));
        p.resolve(r.access_token);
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

  /** Interactive sign-in; call from a click handler so the popup isn't blocked. */
  signIn(): Promise<string> {
    return this.request(this.hasSignedInBefore ? '' : 'consent');
  }

  /**
   * A valid access token. A new one needs Google's window, which browsers (phones especially) only allow straight after a
   * tap or key press: without one, fail at once so sync shows "Sign in to sync" and the next tap signs in.
   */
  getToken = async (): Promise<string> => {
    if (this.token && Date.now() < this.expiresAt - 60_000) return this.token;
    const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (activation && !activation.isActive) throw new Error('Sign in again to keep syncing');
    return this.request('');
  };

  signOut(): void {
    if (this.token) window.google?.accounts.oauth2.revoke(this.token, () => {});
    this.token = null;
    this.expiresAt = 0;
    localStorage.removeItem(SIGNED_IN_HINT);
    localStorage.removeItem(TOKEN_KEY);
  }
}
