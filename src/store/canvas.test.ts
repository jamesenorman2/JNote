import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { JNoteDB } from './db';
import { Repo } from './repo';
import { parseBoxes, splitBlocks } from '../model/canvas';

let n = 0;
let db: JNoteDB, repo: Repo;
beforeEach(() => {
  db = new JNoteDB(`canvas-${++n}`);
  repo = new Repo(db, 'root');
});

async function page(body: string) {
  const nb = await repo.createNotebook('N');
  const sec = await repo.createFolder(nb, 'S', 'section');
  const id = await repo.createPage(sec, 'P');
  await repo.setPageBody(id, body);
  return id;
}

describe('canvas pages', () => {
  it('switches flow -> canvas -> flow without losing text, reloading the editor each time', async () => {
    const id = await page('Hello\n\n- a\n- b\n');
    const rev0 = (await db.bodies.get(id))!.rev;
    await repo.setPageLayout(id, 'canvas');
    let node = (await db.nodes.get(id))!;
    expect(node.meta?.layout).toBe('canvas');
    expect(parseBoxes(node.meta?.canvas)).toHaveLength(1);
    expect(splitBlocks((await db.bodies.get(id))!.body)).toEqual(['Hello\n\n- a\n- b']);
    expect((await db.bodies.get(id))!.rev).toBe(rev0 + 1);

    await repo.setPageCanvas(id, ['left', 'right'], [{ x: 24, y: 24, w: 300, h: 50 }, { x: 400, y: 24, w: 300, h: 50 }]);
    expect((await db.bodies.get(id))!.rev).toBe(rev0 + 1); // the canvas's own edits do not reload it
    await repo.setPageLayout(id, 'flow');
    node = (await db.nodes.get(id))!;
    expect(node.meta?.layout).toBe('flow');
    expect(node.meta?.canvas).toBeUndefined();
    expect((await db.bodies.get(id))!.body).toBe('left\n\nright\n');
    expect(node.dirty).toBe('create');
  });

  it('does nothing when asked for the layout it already has', async () => {
    const id = await page('x\n');
    const rev = (await db.bodies.get(id))!.rev;
    await repo.setPageLayout(id, 'flow');
    expect((await db.bodies.get(id))!.rev).toBe(rev);
  });
});
