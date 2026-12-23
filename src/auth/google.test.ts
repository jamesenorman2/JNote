// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleAuth } from './google';

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('GoogleAuth token persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', answer(404, { error: 'not-configured' })); // no server sign-in: popup only
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reuses a saved, still-valid token after a refresh without asking Google', async () => {
    localStorage.setItem('jnote.token', JSON.stringify({ t: 'abc', exp: Date.now() + 30 * 60_000 }));
    expect(await new GoogleAuth('id').getToken()).toBe('abc');
  });

  it('ignores an expired or corrupt saved token and asks Google for a new one', async () => {
    (window as unknown as { google: unknown }).google = {
      accounts: { oauth2: { initTokenClient: (c: { callback: (r: { access_token: string; expires_in: number }) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 'fresh', expires_in: 3600 }) }), revoke: () => {} } },
    };
    localStorage.setItem('jnote.token', JSON.stringify({ t: 'old', exp: Date.now() - 1000 }));
    expect(await new GoogleAuth('id').getToken()).toBe('fresh');
    expect(JSON.parse(localStorage.getItem('jnote.token')!).t).toBe('fresh');
    localStorage.setItem('jnote.token', '{not json');
    expect(() => new GoogleAuth('id')).not.toThrow();
  });

  it('signing out forgets the token', () => {
    localStorage.setItem('jnote.token', JSON.stringify({ t: 'abc', exp: Date.now() + 3_600_000 }));
    new GoogleAuth('id').signOut();
    expect(localStorage.getItem('jnote.token')).toBeNull();
  });

  describe('expired token', () => {
    let asked = 0;
    const silentGoogle = () => {
      asked = 0;
      (window as unknown as { google: unknown }).google = {
        accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken: () => { asked++; } }), revoke: () => {} } },
      };
    };
    afterEach(() => {
      vi.useRealTimers();
      delete (navigator as unknown as { userActivation?: unknown }).userActivation;
    });
    it('fails at once instead of opening Google without a tap (phones block that)', async () => {
      silentGoogle();
      Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
      await expect(new GoogleAuth('id').getToken()).rejects.toThrow(/Sign in again/);
      expect(asked).toBe(0);
    });
    it('gives up on a Google window that never answers, so sync is not stuck for ever', async () => {
      silentGoogle();
      vi.useFakeTimers();
      const p = new GoogleAuth('id').signIn();
      const check = expect(p).rejects.toThrow(/did not answer/);
      await vi.advanceTimersByTimeAsync(91_000);
      await check;
      expect(asked).toBe(1);
    });
  });

  describe('server sign-in (stays signed in)', () => {
    it('gets fresh tokens from the server without Google or a tap', async () => {
      const f = answer(200, { access_token: 'srv', expires_in: 3600 });
      vi.stubGlobal('fetch', f);
      Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
      const auth = new GoogleAuth('id');
      expect(await auth.getToken()).toBe('srv');
      expect(auth.usesServer).toBe(true);
      expect(await auth.getToken()).toBe('srv');
      expect(f).toHaveBeenCalledTimes(1); // cached until it nearly expires
      delete (navigator as unknown as { userActivation?: unknown }).userActivation;
    });
    it('asks for sign-in when the server has no session, and signIn goes to the sign-in page', async () => {
      vi.stubGlobal('fetch', answer(401, { error: 'signin' }));
      const auth = new GoogleAuth('id');
      await expect(auth.getToken()).rejects.toThrow(/Sign in again/);
      const go = vi.spyOn(auth, 'redirectToGoogle').mockImplementation(() => {});
      void auth.signIn();
      await vi.waitFor(() => expect(go).toHaveBeenCalled());
    });
    it('uses the popup, not the same page again, after the server sign-in failed', async () => {
      vi.stubGlobal('fetch', answer(401, { error: 'signin' }));
      (window as unknown as { google: unknown }).google = {
        accounts: { oauth2: { initTokenClient: (c: { callback: (r: { access_token: string; expires_in: number }) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 'pop', expires_in: 3600 }) }), revoke: () => {} } },
      };
      const auth = new GoogleAuth('id');
      const go = vi.spyOn(auth, 'redirectToGoogle').mockImplementation(() => {});
      auth.noteServerFailed();
      expect(await auth.signIn()).toBe('pop');
      expect(go).not.toHaveBeenCalled();
      localStorage.setItem('jnote.authServerFailed', String(Date.now() - 2 * 60 * 60_000)); // an hour later the page is tried again
      void auth.signIn();
      await vi.waitFor(() => expect(go).toHaveBeenCalled());
    });
    it('remembers when the server is not set up and uses the popup from then on', async () => {
      const f = answer(404, { error: 'not-configured' });
      vi.stubGlobal('fetch', f);
      (window as unknown as { google: unknown }).google = {
        accounts: { oauth2: { initTokenClient: (c: { callback: (r: { access_token: string; expires_in: number }) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 'pop', expires_in: 1 }) }), revoke: () => {} } },
      };
      const auth = new GoogleAuth('id');
      expect(await auth.getToken()).toBe('pop');
      expect(auth.usesServer).toBe(false);
      expect(await auth.getToken()).toBe('pop'); // short-lived token, asks Google again but not the server
      expect(f).toHaveBeenCalledTimes(1);
    });
    it('a network failure reads as offline, not as signed out', async () => {
      localStorage.setItem('jnote.authServer', '1');
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
      await expect(new GoogleAuth('id').getToken()).rejects.toThrow('offline');
    });
  });
});
