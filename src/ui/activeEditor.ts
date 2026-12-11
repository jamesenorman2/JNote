import { useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/react';

/** The text editor the formatting toolbar is showing (the page, or the canvas box last clicked), so the page bar's Undo/Redo can reach it. */
let current: Editor | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const activeEditor = {
  get: () => current,
  set(e: Editor | null) { if (current !== e) { current = e; tell(); } },
  /** Forget `e` if it is still the active one (it is being removed). */
  release(e: Editor) { if (current === e) { current = null; tell(); } },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};

export const useActiveEditor = (): Editor | null => useSyncExternalStore(activeEditor.subscribe, activeEditor.get);
