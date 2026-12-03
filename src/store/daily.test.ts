import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from './db';
import { Repo } from './repo';
import { SyncEngine } from '../sync/engine';

let n = 0;
let drive: FakeDrive, db: JNoteDB, repo: Repo, engine: SyncEngine;
beforeEach(() => {
  drive = new FakeDrive();
  db = new JNoteDB(`daily-${++n}`);
  repo = new Repo(db, 'root');
  engine = new SyncEngine(db, drive, 'root');
});

describe('daily notes', () => {
  const day = new Date(2026, 11, 3, 9, 0);

  it('creates Daily/2026/12/2026-12-03 once from a template, even when asked twice at once', async () => {
    const [a, b] = await Promise.all([repo.openDaily(day), repo.openDaily(day)]);
    expect(a).toBe(b);
    expect(await repo.openDaily(day)).toBe(a);
    const nodes = await db.nodes.toArray();
    expect(nodes.filter((x) => x.kind === 'page')).toHaveLength(1);
    const page = nodes.find((x) => x.kind === 'page')!;
    expect(page.name).toBe('2026-12-03');
    expect(page.meta?.title).toBe('Thursday 3 December 2026');
    expect((await db.bodies.get(page.id))?.body).toContain('## Plan');
    expect(nodes.map((x) => x.name).filter((x) => ['Daily', '2026', '12'].includes(x)).sort()).toEqual(['12', '2026', 'Daily']);
  });

  it('puts the file at Daily/2026/12/2026-12-03.md in Drive, and the next day beside it', async () => {
    await repo.openDaily(day);
    await repo.openDaily(new Date(2026, 11, 4, 9, 0));
    await engine.sync(); await engine.sync();
    const month = drive.child(drive.child(drive.child('root', 'Daily')!.id, '2026')!.id, '12')!;
    expect(drive.child(month.id, '2026-12-03.md')).toBeTruthy();
    expect(drive.child(month.id, '2026-12-04.md')).toBeTruthy();
  });
});

describe('createPageWith / inbox', () => {
  it('creates a page with content, tags and extra header fields in the Inbox', async () => {
    const inbox = await repo.inboxId();
    expect(await repo.inboxId()).toBe(inbox);
    const id = await repo.createPageWith(inbox, { title: 'Clip', body: 'hello\n', tags: ['clip'], extra: { source: 'https://x.io' } });
    const node = (await db.nodes.get(id))!;
    expect(node.meta).toMatchObject({ title: 'Clip', tags: ['clip'], source: 'https://x.io' });
    expect((await db.bodies.get(id))?.body).toBe('hello\n');
  });
});
