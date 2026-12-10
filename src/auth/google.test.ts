// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleAuth } from './google';

describe('GoogleAuth token persistence', () => {
  beforeEach(() => localStorage.clear());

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
});
