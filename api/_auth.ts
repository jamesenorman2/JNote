import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Staying signed in to Google. The browser alone can only get one-hour tokens through a popup, so the app asked to
 * sign in again every hour. Here the server does Google's "authorization code" sign-in once (full page, works in the
 * installed phone app too), keeps the long-lived refresh token in an encrypted HttpOnly cookie that page scripts cannot
 * read, and hands the app a fresh one-hour access token whenever it asks. Without the settings below everything falls
 * back to the old popup sign-in.
 *
 * Settings (Vercel → Project → Settings → Environment Variables, never in the repo or chat):
 *   GOOGLE_CLIENT_SECRET   the OAuth client's secret (Google Cloud Console → Credentials → the Web client)
 *   JNOTE_SESSION_SECRET   any long random text (32+ characters); encrypts the cookie
 *   GOOGLE_CLIENT_ID       optional, defaults to VITE_GOOGLE_CLIENT_ID
 *   ALLOWED_EMAIL          optional here: when set, only that Google account can sign in this way
 * Google Cloud Console → the Web client → Authorized redirect URIs must include https://<site>/api/auth/callback.
 */
export interface AuthEnv {
  GOOGLE_CLIENT_ID?: string;
  VITE_GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  JNOTE_SESSION_SECRET?: string;
  ALLOWED_EMAIL?: string;
}

export interface Tokens { access_token: string; expires_in: number; refresh_token?: string }
export class GoogleRefused extends Error {}

export interface AuthDeps {
  /** Exchange the code from Google's redirect for tokens. */
  exchange: (code: string, redirectUri: string, env: Required<Pick<AuthEnv, 'GOOGLE_CLIENT_SECRET'>> & { clientId: string }) => Promise<Tokens>;
  /** A fresh access token from the refresh token; throws GoogleRefused when Google no longer accepts it. */
  refresh: (refreshToken: string, env: { clientId: string; GOOGLE_CLIENT_SECRET: string }) => Promise<Tokens>;
  /** The Google account an access token belongs to (null if the token is not valid). */
  emailFor: (accessToken: string) => Promise<string | null>;
  revoke?: (token: string) => Promise<void>;
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const RT_COOKIE = 'jn_rt';
const STATE_COOKIE = 'jn_state';
const COOKIE_PATH = '/api/auth';
const KEEP_DAYS = 180;

const clientIdOf = (env: AuthEnv) => (env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim();
export function configured(env: AuthEnv): boolean {
  return !!clientIdOf(env) && !!env.GOOGLE_CLIENT_SECRET?.trim() && (env.JNOTE_SESSION_SECRET?.trim().length ?? 0) >= 16;
}

// ---- encrypted cookie --------------------------------------------------------------------------

const keyOf = (secret: string) => createHash('sha256').update(`jnote-session:${secret}`).digest();
export function seal(text: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}
export function unseal(sealed: string, secret: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const d = createDecipheriv('aes-256-gcm', keyOf(secret), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=${COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const clearCookie = (name: string) => setCookie(name, '', 0);

const json = (status: number, body: unknown, extra: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
function redirect(to: string, setCookies: string[] = []): Response {
  const h = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of setCookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
}
const callbackUrl = (req: Request) => `${new URL(req.url).origin}/api/auth/callback`;

// ---- the four steps ------------------------------------------------------------------------------

/** GET /api/auth/start: off to Google's sign-in page, asking for offline access (that is what gives a refresh token). */
export function start(req: Request, env: AuthEnv): Response {
  if (!configured(env)) return json(503, { error: 'not-configured' });
  const state = randomBytes(16).toString('hex');
  const hint = new URL(req.url).searchParams.get('hint') ?? env.ALLOWED_EMAIL ?? '';
  const q = new URLSearchParams({
    client_id: clientIdOf(env),
    redirect_uri: callbackUrl(req),
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent', // Google only returns a refresh token when the consent screen is shown
    include_granted_scopes: 'true',
    state,
  });
  if (hint) q.set('login_hint', hint);
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, [setCookie(STATE_COOKIE, state, 600)]);
}

/** GET /api/auth/callback: Google sends the user back here with a code; swap it for tokens and keep the refresh token. */
export async function callback(req: Request, env: AuthEnv, deps: AuthDeps): Promise<Response> {
  if (!configured(env)) return json(503, { error: 'not-configured' });
  const url = new URL(req.url);
  const back = (why: string) => redirect(`/?signin=${why}`, [clearCookie(STATE_COOKIE)]);
  if (url.searchParams.get('error')) return back('cancelled');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || cookies(req)[STATE_COOKIE] !== state) return back('expired');
  let t: Tokens;
  try {
    t = await deps.exchange(code, callbackUrl(req), { clientId: clientIdOf(env), GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET! });
  } catch {
    return back('failed');
  }
  if (!t.refresh_token) return back('no-refresh');
  if (env.ALLOWED_EMAIL?.trim()) {
    const email = await deps.emailFor(t.access_token);
    if (!email || email.toLowerCase() !== env.ALLOWED_EMAIL.trim().toLowerCase()) {
      await deps.revoke?.(t.refresh_token).catch(() => {});
      return back('wrong-account');
    }
  }
  return redirect('/?signin=ok', [clearCookie(STATE_COOKIE), setCookie(RT_COOKIE, seal(t.refresh_token, env.JNOTE_SESSION_SECRET!), KEEP_DAYS * 86400)]);
}

/** POST /api/auth/token: a fresh one-hour access token, or 401 {error:'signin'} when a (new) sign-in is needed. */
export async function token(req: Request, env: AuthEnv, deps: AuthDeps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (!configured(env)) return json(404, { error: 'not-configured' });
  const sealed = cookies(req)[RT_COOKIE];
  const rt = sealed ? unseal(sealed, env.JNOTE_SESSION_SECRET!) : null;
  if (!rt) return json(401, { error: 'signin' }, sealed ? { 'set-cookie': clearCookie(RT_COOKIE) } : {});
  try {
    const t = await deps.refresh(rt, { clientId: clientIdOf(env), GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET! });
    // Keep the cookie alive while the app is used (rolling 180 days); Google may also hand out a new refresh token.
    return json(200, { access_token: t.access_token, expires_in: t.expires_in }, { 'set-cookie': setCookie(RT_COOKIE, seal(t.refresh_token ?? rt, env.JNOTE_SESSION_SECRET!), KEEP_DAYS * 86400) });
  } catch (e) {
    if (e instanceof GoogleRefused) return json(401, { error: 'signin' }, { 'set-cookie': clearCookie(RT_COOKIE) });
    return json(502, { error: 'google-unavailable' });
  }
}

/** POST /api/auth/logout: forget (and revoke) the refresh token. */
export async function logout(req: Request, env: AuthEnv, deps: Pick<AuthDeps, 'revoke'>): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const sealed = cookies(req)[RT_COOKIE];
  const rt = sealed && env.JNOTE_SESSION_SECRET ? unseal(sealed, env.JNOTE_SESSION_SECRET) : null;
  if (rt) await deps.revoke?.(rt).catch(() => {});
  return json(200, { ok: true }, { 'set-cookie': clearCookie(RT_COOKIE) });
}

// ---- Google's token endpoint -----------------------------------------------------------------

async function tokenRequest(params: Record<string, string>, fetchImpl: typeof fetch): Promise<Tokens> {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<Tokens> & { error?: string };
  if (res.status === 400 || res.status === 401) throw new GoogleRefused(body.error ?? 'refused');
  if (!res.ok || !body.access_token) throw new Error(`Google token endpoint: ${res.status}`);
  return { access_token: body.access_token, expires_in: body.expires_in ?? 3600, refresh_token: body.refresh_token };
}

export const googleDeps = (fetchImpl: typeof fetch = fetch): Omit<AuthDeps, 'emailFor'> => ({
  exchange: (code, redirectUri, env) =>
    tokenRequest({ code, client_id: env.clientId, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: 'authorization_code' }, fetchImpl),
  refresh: (rt, env) => tokenRequest({ refresh_token: rt, client_id: env.clientId, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }, fetchImpl),
  revoke: async (t) => { await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, { method: 'POST' }); },
});
