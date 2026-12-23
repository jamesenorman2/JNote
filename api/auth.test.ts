import { describe, expect, it, vi } from 'vitest';
import { callback, configured, GoogleRefused, googleDeps, logout, seal, start, token, unseal, type AuthDeps } from './_auth.js';

const env = { VITE_GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', JNOTE_SESSION_SECRET: 'a-long-session-secret-0123456789', ALLOWED_EMAIL: 'Me@Example.com' };
const deps = (over: Partial<AuthDeps> = {}): AuthDeps => ({
  exchange: vi.fn(async () => ({ access_token: 'at', expires_in: 3599, refresh_token: 'rt' })),
  refresh: vi.fn(async () => ({ access_token: 'at2', expires_in: 3599 })),
  emailFor: vi.fn(async () => 'me@example.com'),
  revoke: vi.fn(async () => {}),
  ...over,
});
const cookieOf = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0].slice(name.length + 1);

async function signedIn(d = deps()) {
  const s = start(new Request('https://app.test/api/auth/start'), env);
  const state = cookieOf(s, 'jn_state')!;
  const cb = await callback(new Request(`https://app.test/api/auth/callback?code=c&state=${state}`, { headers: { cookie: `jn_state=${state}` } }), env, d);
  return { cb, rt: decodeURIComponent(cookieOf(cb, 'jn_rt') ?? '') };
}
const postToken = (cookie: string, d = deps()) =>
  token(new Request('https://app.test/api/auth/token', { method: 'POST', headers: { cookie: `jn_rt=${encodeURIComponent(cookie)}` } }), env, d);

describe('staying signed in (server-side Google sign-in)', () => {
  it('is off until the client secret and session secret are set', () => {
    expect(configured({})).toBe(false);
    expect(configured({ VITE_GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's' })).toBe(false);
    expect(configured({ ...env, JNOTE_SESSION_SECRET: 'short' })).toBe(false);
    expect(configured(env)).toBe(true);
    expect(start(new Request('https://app.test/api/auth/start'), {}).status).toBe(503);
  });

  it('sends the user to Google asking for offline access, with a state cookie', () => {
    const res = start(new Request('https://app.test/api/auth/start'), env);
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get('location')!);
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/api/auth/callback');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive');
    expect(url.searchParams.get('state')).toBe(cookieOf(res, 'jn_state'));
  });

  it('keeps the refresh token only in an encrypted, HttpOnly cookie', async () => {
    const { cb, rt } = await signedIn();
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/?signin=ok');
    const raw = cb.headers.getSetCookie().find((c) => c.startsWith('jn_rt='))!;
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/Secure/);
    expect(raw).toMatch(/Path=\/api\/auth/);
    expect(rt).not.toContain('rt');
    expect(unseal(rt, env.JNOTE_SESSION_SECRET)).toBe('rt');
    expect(unseal(rt, 'another-secret-0123456789')).toBeNull();
  });

  it('refuses a callback with a missing or wrong state, or another Google account', async () => {
    const bad = await callback(new Request('https://app.test/api/auth/callback?code=c&state=x', { headers: { cookie: 'jn_state=y' } }), env, deps());
    expect(bad.headers.get('location')).toBe('/?signin=expired');
    const d = deps({ emailFor: vi.fn(async () => 'stranger@example.com') });
    const { cb } = await signedIn(d);
    expect(cb.headers.get('location')).toBe('/?signin=wrong-account');
    expect(cookieOf(cb, 'jn_rt')).toBeUndefined();
    expect(d.revoke).toHaveBeenCalledWith('rt');
    const none = await signedIn(deps({ exchange: vi.fn(async () => ({ access_token: 'a', expires_in: 1 })) }));
    expect(none.cb.headers.get('location')).toBe('/?signin=no-refresh');
  });

  it('hands out fresh access tokens without asking Google again', async () => {
    const { rt } = await signedIn();
    const d = deps();
    const res = await postToken(rt, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'at2', expires_in: 3599 });
    expect(d.refresh).toHaveBeenCalledWith('rt', { clientId: 'cid', GOOGLE_CLIENT_SECRET: 'sec' });
    expect(cookieOf(res, 'jn_rt')).toBeTruthy(); // rolling expiry
  });

  it('says "sign in" when there is no cookie, a tampered one, or Google has withdrawn it', async () => {
    const none = await token(new Request('https://app.test/api/auth/token', { method: 'POST' }), env, deps());
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ error: 'signin' });
    expect((await postToken('tampered')).status).toBe(401);
    const { rt } = await signedIn();
    const gone = await postToken(rt, deps({ refresh: vi.fn(async () => { throw new GoogleRefused('invalid_grant'); }) }));
    expect(gone.status).toBe(401);
    expect(cookieOf(gone, 'jn_rt')).toBe('');
    const down = await postToken(rt, deps({ refresh: vi.fn(async () => { throw new Error('503'); }) }));
    expect(down.status).toBe(502);
    expect(cookieOf(down, 'jn_rt')).toBeUndefined(); // a Google outage must not sign the user out
  });

  it('answers 404 when not set up, so the app falls back to the popup sign-in', async () => {
    expect((await token(new Request('https://app.test/api/auth/token', { method: 'POST' }), {}, deps())).status).toBe(404);
  });

  it('signing out clears and revokes the token', async () => {
    const { rt } = await signedIn();
    const d = deps();
    const res = await logout(new Request('https://app.test/api/auth/logout', { method: 'POST', headers: { cookie: `jn_rt=${encodeURIComponent(rt)}` } }), env, d);
    expect(res.status).toBe(200);
    expect(cookieOf(res, 'jn_rt')).toBe('');
    expect(d.revoke).toHaveBeenCalledWith('rt');
  });

  it('talks to Google\'s token endpoint with a form post', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ access_token: 'x', expires_in: 10 }), { status: 200 }));
    const t = await googleDeps(f as unknown as typeof fetch).refresh('rt', { clientId: 'cid', GOOGLE_CLIENT_SECRET: 'sec' });
    expect(t).toEqual({ access_token: 'x', expires_in: 10, refresh_token: undefined });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(String(init.body)).toContain('grant_type=refresh_token');
    const refused = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    await expect(googleDeps(refused as unknown as typeof fetch).refresh('rt', { clientId: 'c', GOOGLE_CLIENT_SECRET: 's' })).rejects.toBeInstanceOf(GoogleRefused);
  });

  it('round-trips sealed text', () => {
    expect(unseal(seal('hello', 'k'.repeat(20)), 'k'.repeat(20))).toBe('hello');
  });
});
