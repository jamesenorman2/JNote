/** Small non-blocking messages ("Picture added", "Couldn't sync"). Unlike dialogs they never stop the person typing. */
export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'ok' | 'error';
  action?: { label: string; run: () => void };
}

let list: Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const toasts = {
  show(text: string, opts: { kind?: Toast['kind']; action?: Toast['action']; ms?: number } = {}): number {
    const kind = opts.kind ?? 'info';
    const id = next++;
    // The same message twice in a row replaces the first instead of stacking.
    list = [...list.filter((t) => t.text !== text), { id, text, kind, action: opts.action }].slice(-4);
    emit();
    const ms = opts.ms ?? (kind === 'error' || opts.action ? 7000 : 3000);
    if (ms > 0) setTimeout(() => toasts.dismiss(id), ms);
    return id;
  },
  ok: (text: string) => toasts.show(text, { kind: 'ok' }),
  error: (text: string, action?: Toast['action']) => toasts.show(text, { kind: 'error', action }),
  dismiss(id: number): void {
    if (!list.some((t) => t.id === id)) return;
    list = list.filter((t) => t.id !== id);
    emit();
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  snapshot: (): Toast[] => list,
};
