import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from './db';
import { Repo } from './repo';
import { Bin } from './bin';
import { SyncEngine } from '../sync/engine';

let n = 0;
let drive: FakeDrive, db: JNoteDB, engine: SyncEngine, repo: Repo, bin: Bin;
beforeEach(() => {
  drive = new FakeDrive();
  db = new JNoteDB(`bin-${++n}`);
  engine = new SyncEngine(db, drive, 'root', () => new Date('2026-12-03T12:00:00Z'));
  repo = new Repo(db, 'root');
  bin = new Bin(drive, engine);
});
const sync = async () => { await engine.sync(); await engine.hydrate(); await engine.sync(); };

async function seed() {
  const nb = await repo.createNotebook('Work');
  const sec = await repo.createFolder(nb, 'Plans', 'section');
  const pg = await repo.createPage(sec, 'First');
  await repo.setPageBody(pg, 'hello\n');
  await sync();
  return (await db.nodes.toArray()).find((x) => x.meta?.title === 'First')!;
}

describe('recycle bin', () => {
  it('moves a deleted page into .jnote/trash with where it came from, and lists it', async () => {
    const page = await seed();
    await repo.deleteNode(page.id);
    await sync();
    expect(await db.nodes.get(page.id)).toBeUndefined();
    const items = await bin.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'First', kind: 'page', fromPath: 'Work / Plans' });
    const file = drive.child((await engine.trashFolderId()), 'First.md')!;
    expect(file.trashed).toBe(false);
  });

  it('restores the page to its section', async () => {
    const page = await seed();
    await repo.deleteNode(page.id);
    await sync();
    await bin.restore((await bin.list())[0], 'root');
    await sync();
    const back = (await db.nodes.toArray()).find((x) => x.meta?.title === 'First')!;
    expect(back).toBeTruthy();
    expect((await db.bodies.get(back.id))?.body).toContain('hello');
    expect(await bin.list()).toHaveLength(0);
  });

  it('restores a deleted section with its pages', async () => {
    const page = await seed();
    await repo.deleteNode(page.parentId);
    await sync();
    expect((await db.nodes.toArray()).filter((x) => x.kind === 'page')).toHaveLength(0);
    await bin.restore((await bin.list())[0], 'root');
    await sync();
    expect((await db.nodes.toArray()).filter((x) => x.kind === 'page')).toHaveLength(1);
  });

  it('refuses to restore a page whose section is gone', async () => {
    const page = await seed();
    await repo.deleteNode(page.id);
    await sync();
    await repo.deleteNode(page.parentId);
    await sync();
    const item = (await bin.list()).find((i) => i.kind === 'page')!;
    await expect(bin.restore(item, 'root')).rejects.toThrow(/section/);
  });

  it('keeps .jnote contents out of the notes', async () => {
    await seed();
    drive.addFile(drive.child(drive.child('root', '.jnote')?.id ?? drive.addFolder('root', '.jnote'), 'x')?.id ?? drive.addFolder(drive.child('root', '.jnote')!.id, 'import-report'), 'report.md', '# report');
    await sync();
    expect((await db.nodes.toArray()).some((x) => x.name === 'report' || x.name === '.jnote')).toBe(false);
  });
});
