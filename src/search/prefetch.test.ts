import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { JNoteDB } from '../store/db';
import { prefetchDocuments } from './prefetch';

let n = 0;
async function setup() {
  const db = new JNoteDB(`prefetch-${++n}`);
  await db.nodes.put({ id: 'sec', kind: 'folder', parentId: 'root', name: 'S' });
  await db.nodes.put({ id: 'p1', kind: 'page', parentId: 'sec', name: 'P1', meta: { id: 'PAGE1' } });
  await db.bodies.put({
    id: 'p1', rev: 1,
    body: '[spec](_attachments/PAGE1/spec.pdf) [sheet](_attachments/PAGE1/costs.xlsx) ![pic](_attachments/PAGE1/photo.png) [zip](_attachments/PAGE1/bundle.zip) [have](_attachments/PAGE1/old.docx) [gone](_attachments/PAGE1/gone.pdf)',
  });
  await db.blobs.put({ id: 'PAGE1/old.docx', pageId: 'PAGE1', name: 'old.docx', mime: 'x', blob: new Blob(['x']) });
  return db;
}

describe('prefetchDocuments', () => {
  it('downloads missing documents only (not pictures, unreadable types or files already here) and remembers misses', async () => {
    const db = await setup();
    const asked: string[] = [];
    const files = { get: async (path: string) => { asked.push(path); return path.endsWith('gone.pdf') ? undefined : new Blob(['data']); } };
    const r = await prefetchDocuments(db, files);
    expect(asked.sort()).toEqual(['_attachments/PAGE1/costs.xlsx', '_attachments/PAGE1/gone.pdf', '_attachments/PAGE1/spec.pdf']);
    expect(r).toEqual({ fetched: 2, missing: 1, total: 3 });

    asked.length = 0;
    await prefetchDocuments(db, files, { now: () => Date.now() + 1000 });
    expect(asked.sort()).toEqual(['_attachments/PAGE1/costs.xlsx', '_attachments/PAGE1/spec.pdf']); // the fake never cached them; the missing one is not retried yet
    asked.length = 0;
    await prefetchDocuments(db, files, { now: () => Date.now() + 2 * 24 * 3600 * 1000 });
    expect(asked).toContain('_attachments/PAGE1/gone.pdf'); // retried after a day
  });

  it('does not count offline failures as missing files', async () => {
    const db = await setup();
    const r = await prefetchDocuments(db, { get: async () => { throw new TypeError('offline'); } });
    expect(r.fetched).toBe(0);
    expect(await db.getKv('prefetch-missed')).toBeUndefined();
  });

  it('stops when asked', async () => {
    const db = await setup();
    let calls = 0;
    await prefetchDocuments(db, { get: async () => { calls++; return new Blob(['x']); } }, { shouldStop: () => calls >= 1, concurrency: 1 });
    expect(calls).toBe(1);
  });
});
