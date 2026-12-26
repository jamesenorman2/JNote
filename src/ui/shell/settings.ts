import { useSyncExternalStore } from 'react';

/**
 * Layout and navigation choices. Kept per device (localStorage `jnote.settings`), so a phone and a big screen can differ.
 * Each option is independent; the defaults keep the app simple and familiar.
 */
export interface Settings {
  /** Clicking a folder shows its pages and folders as cards (title, first lines, picture, date, colour). */
  folderOverview: boolean;
  /** The folder's contents as tabs across the top of the page area. */
  folderTabs: boolean;
  /** The path above the page ("Projects › Site A") is clickable; each part opens a list of what is inside it. */
  pathMenus: boolean;
  /** Previous / Next page buttons, Alt+↑ / Alt+↓, and swiping left/right on a phone. */
  pageStepping: boolean;
  /** Three columns on wide screens: library (folders only), the folder's page list, then the page. */
  threeColumns: boolean;
  /** Automatic lists in the library: Edited today, Open to-dos, Inbox to sort. */
  smartLists: boolean;
  /** Under each note: matching handbook pages, their documents, calculators and related notes. */
  linked: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  folderOverview: true,
  folderTabs: true,
  pathMenus: true,
  pageStepping: true,
  threeColumns: true,
  smartLists: true,
  linked: true,
};

const KEY = 'jnote.settings';
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) if (typeof saved[k] === 'boolean') out[k] = saved[k] as boolean;
    return out;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let current: Settings = load();

export const settings = {
  get: (): Settings => current,
  set(patch: Partial<Settings>): void {
    current = { ...current, ...patch };
    // Keep only what differs from the defaults, so a later change of default reaches devices that never touched that switch.
    const changed: Partial<Settings> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) if (current[k] !== DEFAULT_SETTINGS[k]) changed[k] = current[k];
    localStorage.setItem(KEY, JSON.stringify(changed));
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Tests: forget the cached copy and read storage again. */
  reload(): void {
    current = load();
  },
};

export const useSettings = (): Settings => useSyncExternalStore(settings.subscribe, settings.get);
