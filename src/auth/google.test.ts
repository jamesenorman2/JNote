// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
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
});
