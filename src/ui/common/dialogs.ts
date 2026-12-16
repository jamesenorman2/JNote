/** In-app replacements for prompt(), confirm() and alert(): they look like the rest of JNote and work in installed apps. */
export type DialogRequest =
  | { kind: 'ask'; message: string; initial: string; okLabel: string; resolve: (v: string | null) => void }
  | { kind: 'confirm'; message: string; okLabel: string; danger: boolean; resolve: (v: boolean) => void }
  | { kind: 'notify'; message: string; resolve: () => void };

type Listener = (current: DialogRequest | null) => void;
const queue: DialogRequest[] = [];
let listener: Listener | null = null;

const publish = () => listener?.(queue[0] ?? null);
const enqueue = (r: DialogRequest) => { queue.push(r); publish(); };

export const dialogs = {
  /** Ask for a line of text. Resolves to the trimmed text (possibly empty), or null if the person cancelled. */
  ask: (message: string, initial = '', okLabel = 'OK') =>
    new Promise<string | null>((resolve) => enqueue({ kind: 'ask', message, initial, okLabel, resolve: (v) => resolve(v === null ? null : v.trim()) })),
  confirm: (message: string, opts: { okLabel?: string; danger?: boolean } = {}) =>
    new Promise<boolean>((resolve) => enqueue({ kind: 'confirm', message, okLabel: opts.okLabel ?? 'OK', danger: !!opts.danger, resolve })),
  notify: (message: string) => new Promise<void>((resolve) => enqueue({ kind: 'notify', message, resolve })),
};

/** Used by the host component. */
export function subscribeDialogs(l: Listener): () => void {
  listener = l;
  publish();
  return () => { if (listener === l) listener = null; };
}
export function finishDialog(): void {
  queue.shift();
  publish();
}
