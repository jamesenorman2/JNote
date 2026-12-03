import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { JNoteDB } from '../store/db';
import { Repo } from '../store/repo';
import { SearchService } from './service';

let n = 0;
let db: JNoteDB, repo: Repo;
const open = (d = db) => new SearchService(d, 'root', { saveAfterMs: 1e9, chunk: 3 });
const titles = (s: SearchService, q: string) => s.search(q).map((h) => h.doc.title).sort();

beforeEach(() => {
  db = new JNoteDB(`search-${++n}`);
  repo = new Repo(db, 'root');
});

async function library() {
  const projects = await repo.createNotebook('Projects');
  const handbook = await repo.createNotebook('Handbook');
  const riverside = await repo.createFolder(projects, 'Riverside', 'section');
  const a = await repo.createPageWith(riverside, { title: 'Steel frame', body: 'Fabricator confirmed for Friday' });
  const b = await repo.createPageWith(handbook, { title: 'Onboarding', body: 'Welcome new starters' });
  return { projects, handbook, riverside, a, b };
}

describe('SearchService', () => {
  it('indexes every page under every top-level folder, including folder names', async () => {
    await library();
    const s = open();
    s.start();
    await s.flush();
    expect(s.status.ready).toBe(true);
    expect(s.status.total).toBe(2);
    expect(titles(s, 'fabricator')).toEqual(['Steel frame']);
    expect(titles(s, 'welcome')).toEqual(['Onboarding']);
    expect(titles(s, 'riverside')).toEqual(['Steel frame']); // folder name is searchable
    expect(titles(s, 'handbook')).toEqual(['Onboarding']);
    s.stop();
  });

  it('follows edits, renames of a folder, moves and deletions without a rebuild', async () => {
    const { riverside, a, handbook } = await library();
    const s = open();
    s.start();
    await s.flush();

    await repo.setPageBody(a, 'Now the bearings are late');
    await s.flush();
    expect(titles(s, 'bearings')).toEqual(['Steel frame']);
    expect(titles(s, 'fabricator')).toEqual([]);

    await repo.renameFolder(riverside, 'Quayside');
    await s.flush();
    expect(titles(s, 'quayside')).toEqual(['Steel frame']);
    expect(titles(s, 'riverside')).toEqual([]);

    await repo.movePage(a, handbook);
    await s.flush();
    expect(s.search('bearings')[0].doc.where).toBe('Handbook');

    await repo.deleteNode(a);
    await s.flush();
    expect(titles(s, 'bearings')).toEqual([]);
    s.stop();
  });

  it('indexes text read from attachments', async () => {
    const { a } = await library();
    const node = (await db.nodes.get(a))!;
    const s = open();
    s.start();
    await s.flush();
    await db.extracted.put({ id: `${node.meta!.id}/spec.pdf`, pageId: node.meta!.id!, name: 'spec.pdf', text: 'galvanising requirements', method: 'pdf', at: 'x' });
    await s.flush();
    const hit = s.search('galvanising')[0];
    expect(hit.doc.title).toBe('Steel frame');
    expect(hit.snippet).toContain('spec.pdf');
    s.stop();
  });

  it('saves the index and a new session only re-reads what changed', async () => {
    const { a } = await library();
    const s1 = open();
    s1.start();
    await s1.flush();
    await s1.save();
    s1.stop();

    await repo.setPageBody(a, 'Totally different words: zebra');
    const s2 = open();
    s2.start();
    await s2.flush();
    expect(s2.status.ready).toBe(true);
    expect(titles(s2, 'zebra')).toEqual(['Steel frame']);
    expect(titles(s2, 'fabricator')).toEqual([]); // the stale snapshot entry was replaced
    expect(titles(s2, 'welcome')).toEqual(['Onboarding']); // unchanged page came from the snapshot
    expect(s2.search('welcome')[0].snippet).toContain('Welcome');
    s2.stop();
  });

  it('answers a search over a few thousand pages in a few milliseconds', async () => {
    const top = await repo.createNotebook('Big');
    const sec = await repo.createFolder(top, 'S', 'section');
    const now = new Date().toISOString();
    const words = Array.from({ length: 4000 }, (_, i) => `w${i.toString(36)}x${(i * 7919) % 1000}`);
    await db.transaction('rw', db.nodes, db.bodies, async () => {
      for (let i = 0; i < 1500; i++) {
        const id = `p${i}`;
        await db.nodes.put({ id, kind: 'page', parentId: sec, name: `Page ${i}`, meta: { id, title: `Page ${i}`, modified: now }, loaded: true });
        await db.bodies.put({ id, body: Array.from({ length: 120 }, (_, k) => words[(i * 31 + k * 17) % words.length]).join(' '), rev: 1 });
      }
    });
    const s = open();
    s.start();
    await s.flush();
    const t = performance.now();
    for (let i = 0; i < 20; i++) s.search(words[i * 37]);
    expect((performance.now() - t) / 20).toBeLessThan(15);
    expect(s.status.total).toBe(1500);
    s.stop();
  }, 60_000);
});
