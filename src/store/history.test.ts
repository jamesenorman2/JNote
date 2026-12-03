import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from './db';
import { Repo } from './repo';
import { History } from './history';
import { SyncEngine } from '../sync/engine';

let n = 0;
let drive: FakeDrive, db: JNoteDB, engine: SyncEngine, repo: Repo, hist: History;
beforeEach(() => {
  drive = new FakeDrive();
  db = new JNoteDB(`hist-${++n}`);
  engine = new SyncEngine(db, drive, 'root');
  repo = new Repo(db, 'root');
  hist = new History(db, drive, repo, engine);
});

describe('page history', () => {
  it('lists versions newest first, previews and restores an old one', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Doc');
    await repo.setPageBody(pg, 'first draft\n');
    await engine.sync(); await engine.hydrate();
    const node = (await db.nodes.toArray()).find((x) => x.meta?.title === 'Doc')!;
    await repo.setPageBody(node.id, 'second draft\n');
    await engine.sync();

    const versions = await hist.list(node.id);
    expect(versions.length).toBeGreaterThanOrEqual(2);
    expect(versions[0].current).toBe(true);
    expect((await hist.preview(node.id, versions[0])).body).toContain('second draft');
    const old = versions.find((v) => !v.current)!;
    expect((await hist.preview(node.id, old)).body).toContain('first draft');

    const revBefore = (await db.bodies.get(node.id))!.rev;
    await hist.restore(node.id, old);
    expect((await db.bodies.get(node.id))!.body).toContain('first draft');
    expect((await db.bodies.get(node.id))!.rev).toBe(revBefore + 1); // editor reloads
    await engine.sync();
    expect(drive.files.get(node.id)!.content).toContain('first draft');
    // restoring does not erase the version we replaced
    expect((await hist.list(node.id)).length).toBeGreaterThan(versions.length);
  });

  it('can mark a version keep-forever', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    await repo.createPage(sec, 'Doc');
    await engine.sync();
    const node = (await db.nodes.toArray()).find((x) => x.meta?.title === 'Doc')!;
    const [v] = await hist.list(node.id);
    await hist.setKeep(node.id, v, true);
    expect((await hist.list(node.id))[0].keepForever).toBe(true);
  });

  it('explains when the page has no Drive copy yet', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Local');
    const offline = new History(db, drive, repo, { sync: async () => { throw new Error('x'); } });
    await expect(offline.list(pg)).rejects.toThrow(/not been saved/);
  });
});
