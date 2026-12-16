import { describe, expect, it } from 'vitest';
import { ago, syncSummary } from './SyncPanel';
import type { SyncStatus } from '../../sync/engine';

const base: SyncStatus = { state: 'idle', pending: 0, loading: 0, notices: [], log: [] };

describe('sync status wording', () => {
  it('says one short thing for each state', () => {
    expect(syncSummary(base)).toMatchObject({ label: 'Saved', tone: 'ok' });
    expect(syncSummary({ ...base, pending: 2 })).toMatchObject({ label: 'Saving 2…', tone: 'busy' });
    expect(syncSummary({ ...base, state: 'offline', pending: 3 })).toMatchObject({ label: 'Offline · 3 waiting', tone: 'warn' });
    expect(syncSummary({ ...base, state: 'auth' }).label).toBe('Sign in to sync');
    expect(syncSummary({ ...base, state: 'error', message: 'Your Google Drive is full' })).toMatchObject({ label: 'Needs attention', tone: 'bad', detail: 'Your Google Drive is full' });
  });
  it('gives times in words', () => {
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    expect(ago(undefined, now)).toBe('not yet');
    expect(ago(now - 10_000, now)).toBe('just now');
    expect(ago(now - 4 * 60_000, now)).toBe('4 min ago');
    expect(ago(now - 3 * 3600_000, now)).toMatch(/^at /);
  });
});
