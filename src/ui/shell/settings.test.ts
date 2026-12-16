// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, settings } from './settings';

describe('settings (per device)', () => {
  beforeEach(() => { localStorage.clear(); settings.reload(); });

  it('starts with the defaults', () => {
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('saves changes, tells listeners, and reads them back', () => {
    let told = 0;
    const off = settings.subscribe(() => told++);
    settings.set({ threeColumns: false });
    off();
    expect(told).toBe(1);
    expect(JSON.parse(localStorage.getItem('jnote.settings')!)).toEqual({ threeColumns: false }); // only what differs from the defaults
    settings.reload();
    expect(settings.get().threeColumns).toBe(false);
  });

  it('ignores damaged or unknown saved values', () => {
    localStorage.setItem('jnote.settings', JSON.stringify({ smartLists: 'yes', folderTabs: false, nonsense: true }));
    settings.reload();
    expect(settings.get()).toEqual({ ...DEFAULT_SETTINGS, folderTabs: false });
    localStorage.setItem('jnote.settings', '{oops');
    settings.reload();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
  });
});
