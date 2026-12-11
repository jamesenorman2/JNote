import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { JNoteDB } from './db';
import { Repo } from './repo';

let n = 0;
let db: JNoteDB, repo: Repo;
beforeEach(() => {
  db = new JNoteDB(`undo-${++n}`);
  repo = new Repo(db, 'root');
});

describe('Undo delete', () => {
  it('puts back a never-synced folder with its pages and text', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const p = await repo.createPage(sec, 'P');
    await repo.setPageBody(p, 'precious');
    const undo = await repo.deleteNode(sec);
    expect(await db.nodes.get(p)).toBeUndefined();
    expect(await undo!()).toBe(true);
    expect((await db.nodes.get(sec))?.name).toBe('S');
    expect((await db.bodies.get(p))?.body).toBe('precious');
  });

  it('cancels a synced deletion that has not reached Drive yet, and says so once it has', async () => {
    await db.nodes.put({ id: 'drive-1', parentId: 'root', kind: 'page', name: 'P.md', meta: { title: 'P' } } as never);
    const undo = await repo.deleteNode('drive-1');
    expect((await db.nodes.get('drive-1'))?.dirty).toBe('trash');
    expect(await undo!()).toBe(true);
    expect((await db.nodes.get('drive-1'))?.dirty).toBeUndefined();
    const again = await repo.deleteNode('drive-1');
    await db.nodes.delete('drive-1'); // the engine pushed it to the Bin
    expect(await again!()).toBe(false);
  });
});
