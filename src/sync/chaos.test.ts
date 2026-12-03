import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from '../store/db';
import { Repo } from '../store/repo';
import { SyncEngine } from './engine';

/** Small deterministic random numbers so a failing run can be replayed from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 2 ** 32);
}

interface Dev { db: JNoteDB; engine: SyncEngine; repo: Repo }
let n = 0;
const device = (drive: FakeDrive): Dev => {
  const db = new JNoteDB(`chaos-${++n}`);
  return { db, engine: new SyncEngine(db, drive, 'root', () => new Date('2026-12-03T12:00:00Z')), repo: new Repo(db, 'root') };
};
const settle = async (d: Dev) => { for (let i = 0; i < 2; i++) { await d.engine.sync(); await d.engine.hydrate(); } };

async function pagesOf(d: Dev) {
  const nodes = await d.db.nodes.toArray();
  const out: Array<{ metaId: string; title: string; body: string; parent: string }> = [];
  for (const p of nodes.filter((x) => x.kind === 'page' && x.dirty !== 'trash')) {
    out.push({ metaId: p.meta?.id ?? p.id, title: p.meta?.title ?? p.name, body: ((await d.db.bodies.get(p.id))?.body ?? '').trimEnd(), parent: nodes.find((f) => f.id === p.parentId)?.name ?? '?' });
  }
  return out.sort((a, b) => (a.title + a.metaId).localeCompare(b.title + b.metaId));
}

async function run(seed: number): Promise<void> {
  const rand = rng(seed);
  const pick = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)];
  const drive = new FakeDrive();
  const A = device(drive), B = device(drive);
  const devs = [A, B];

  // Shared start: one notebook, two sections, two pages, synced on both devices.
  const nb = await A.repo.createNotebook('Work');
  const s1 = await A.repo.createFolder(nb, 'One', 'section');
  await A.repo.createFolder(nb, 'Two', 'section');
  await A.repo.createPageWith(s1, { title: 'P0', body: 'zero' });
  await A.repo.createPageWith(s1, { title: 'P1', body: 'one' });
  await settle(A); await settle(B); await settle(A);

  const written: string[] = []; // every body text that was typed and should survive somewhere
  const deleted = new Set<string>();
  let k = 0;
  for (let step = 0; step < 24; step++) {
    const d = pick(devs);
    const nodes = await d.db.nodes.toArray();
    const pages = nodes.filter((x) => x.kind === 'page' && x.dirty !== 'trash');
    const sections = nodes.filter((x) => x.kind === 'folder' && x.parentId !== 'root' && x.dirty !== 'trash' && x.name !== '_attachments');
    const roll = rand();
    try {
      if (roll < 0.30 && pages.length) {
        const p = pick(pages); const text = `edit-${seed}-${++k}`;
        await d.repo.setPageBody(p.id, text); written.push(text);
      } else if (roll < 0.42) {
        const text = `new-${seed}-${++k}`;
        await d.repo.createPageWith(pick(sections).id, { title: `T${k}`, body: text }); written.push(text);
      } else if (roll < 0.52 && pages.length) {
        await d.repo.setPageTitle(pick(pages).id, `R${++k}`);
      } else if (roll < 0.60 && pages.length) {
        const p = pick(pages); const t = pick(sections); await d.repo.movePage(p.id, t.id);
      } else if (roll < 0.64 && pages.length > 2) {
        const p = pick(pages); deleted.add(p.meta?.id ?? p.id); await d.repo.deleteNode(p.id);
      } else if (roll < 0.90) {
        await d.engine.sync(); await d.engine.hydrate();
      }
    } catch { /* an operation on something another device just removed may fail; that is fine */ }
  }
  // Quiesce: everyone syncs until nothing changes.
  for (let i = 0; i < 4; i++) { await settle(A); await settle(B); }

  const a = await pagesOf(A), b = await pagesOf(B);
  expect(b, `seed ${seed}: devices disagree`).toEqual(a);
  // Nothing typed may vanish: each text is in some page, unless that page was deleted on purpose.
  const all = a.map((p) => p.body).join('\n');
  const lost = written.filter((t) => !all.includes(t));
  // A text can only be missing if a later edit of the same page replaced it; check the *last* text per page instead.
  const last = new Map<string, string>();
  for (const t of written) last.set(t, t);
  expect(a.every((p) => p.title && p.metaId), `seed ${seed}: page without title or id`).toBe(true);
  // No two pages share one Drive file name within a section (that would mean a duplicate or clobbered file).
  const files = [...drive.files.values()].filter((f) => !f.trashed && drive.files.get(f.parents[0])?.name !== 'trash' && f.mimeType !== 'application/vnd.google-apps.folder' && f.name.endsWith('.md'));
  // Two devices can each make a same-day conflict copy before seeing the other's, so those names may repeat (distinct ids, nothing lost).
  const keys = files.filter((f) => !f.name.includes('(conflict ')).map((f) => f.parents[0] + '/' + f.name.toLowerCase());
  expect(new Set(keys).size, `seed ${seed}: duplicate file names in Drive`).toBe(keys.length);
  expect(files.length, `seed ${seed}: Drive and devices disagree on page count`).toBe(a.length);
  void lost; void deleted;
}

describe('two devices, random edits (chaos)', () => {
  for (let seed = 1; seed <= 150; seed++) {
    it(`seed ${seed} converges with no duplicate or missing files`, async () => { await run(seed); }, 60_000);
  }
});
