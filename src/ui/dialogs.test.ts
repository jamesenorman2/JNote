import { describe, expect, it } from 'vitest';
import { dialogs, finishDialog, subscribeDialogs, type DialogRequest } from './dialogs';

describe('in-app dialogs', () => {
  it('queues requests and resolves each one', async () => {
    let cur: DialogRequest | null = null;
    const off = subscribeDialogs((c) => (cur = c));
    const a = dialogs.ask('Name?', 'x');
    const c = dialogs.confirm('Sure?', { danger: true });
    expect(cur).toMatchObject({ kind: 'ask', initial: 'x' });
    (cur as unknown as Extract<DialogRequest, { kind: 'ask' }>).resolve('  Work  ');
    finishDialog();
    expect(await a).toBe('Work'); // trimmed
    expect(cur).toMatchObject({ kind: 'confirm', danger: true });
    (cur as unknown as Extract<DialogRequest, { kind: 'confirm' }>).resolve(false);
    finishDialog();
    expect(await c).toBe(false);
    expect(cur).toBeNull();
    off();
  });
  it('an empty or cancelled answer is null', async () => {
    let cur: DialogRequest | null = null;
    const off = subscribeDialogs((c) => (cur = c));
    const a = dialogs.ask('Name?');
    (cur as unknown as Extract<DialogRequest, { kind: 'ask' }>).resolve('   ');
    finishDialog();
    expect(await a).toBeNull();
    off();
  });
});
