import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { JNoteDB } from './db';
import { Repo } from './repo';
import { indexNodes, notebooks } from '../model/tree';

let n = 0;
let db: JNoteDB, repo: Repo;
beforeEach(() => {
  db = new JNoteDB(`nborder-${++n}`);
  repo = new Repo(db, 'root');
});
const names = async () => notebooks(indexNodes(await db.nodes.toArray(), 'root')).map((x) => x.name);

describe('notebook order', () => {
  it('is alphabetical until moved, then keeps the chosen order (stored in each notebook, so it syncs)', async () => {
    const a = await repo.createNotebook('Alpha');
    await repo.createNotebook('Beta');
    const c = await repo.createNotebook('Gamma');
    expect(await names()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await repo.placeNotebook(c, a, 'before');
    expect(await names()).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect((await db.nodes.get(c))?.sidecar?.order).toBe(0);
    expect((await db.nodes.get(c))?.sidecarDirty).toBe(true);
    expect(await repo.moveNotebook(a, 1)).toBe(true);
    expect(await names()).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect(await repo.moveNotebook(a, 1)).toBe(false);
  });
  it('puts new notebooks after the ordered ones', async () => {
    const a = await repo.createNotebook('Zed');
    const b = await repo.createNotebook('Yak');
    await repo.placeNotebook(a, b, 'before');
    await repo.createNotebook('Aardvark');
    expect(await names()).toEqual(['Zed', 'Yak', 'Aardvark']);
  });
});

describe('bookmark colours', () => {
  it('stores a page colour in its front matter and a folder colour in its sidecar, both marked for upload', async () => {
    const { serializePage, parsePage } = await import('../model/page');
    const nb = await repo.createNotebook('N');
    const p = await repo.createPage(nb, 'P');
    await repo.setPageColor(p, 'teal');
    const page = (await db.nodes.get(p))!;
    expect(parsePage(serializePage(page.meta!, 'x')).meta.color).toBe('teal');
    await repo.setFolderColor(nb, 'red');
    expect((await db.nodes.get(nb))?.sidecar?.color).toBe('red');
    expect((await db.nodes.get(nb))?.sidecarDirty).toBe(true);
    await repo.setFolderColor(nb, undefined);
    expect((await db.nodes.get(nb))?.sidecar).not.toHaveProperty('color');
  });
});
