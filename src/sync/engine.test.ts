import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB, type NodeRec } from '../store/db';
import { Repo } from '../store/repo';
import { Attachments } from '../store/attachments';
import { SyncEngine } from './engine';
import { isLocalId } from '../lib/id';
import { parsePage } from '../model/page';

let n = 0;
let drive: FakeDrive, db: JNoteDB, engine: SyncEngine, repo: Repo;

beforeEach(() => {
  drive = new FakeDrive();
  db = new JNoteDB(`test-${++n}`);
  engine = new SyncEngine(db, drive, 'root', () => new Date('2026-12-03T12:00:00Z'));
  repo = new Repo(db, 'root');
});

const sync = async () => {
  await engine.sync();
  await engine.hydrate();
  await engine.sync(); // second pass settles echoes of our own changes
  await engine.hydrate();
};
const pages = async (): Promise<NodeRec[]> => (await db.nodes.toArray()).filter((x) => x.kind === 'page');
const pageByTitle = async (t: string) => (await pages()).find((p) => p.meta?.title === t)!;
const body = async (id: string) => (await db.bodies.get(id))?.body;

/** Notebook "Work" > section "Plans" > page "First", fully synced. */
async function seeded() {
  const nb = await repo.createNotebook('Work');
  const sec = await repo.createFolder(nb, 'Plans', 'section');
  const pg = await repo.createPage(sec, 'First');
  await repo.setPageBody(pg, 'Hello **world**\n');
  await sync();
  return pageByTitle('First');
}

describe('first sync', () => {
  it('reads the folder tree, sidecars and pages from Drive', async () => {
    const nb = drive.addFolder('root', 'Work');
    drive.addFile(nb, '_notebook.json', '{"color":"#336699"}');
    const sec = drive.addFolder(nb, 'Plans');
    drive.addFile(sec, '_section.json', '{"pages":[{"id":"P2","level":0},{"id":"P1","level":1}]}');
    drive.addFile(sec, 'One.md', '---\nid: P1\ntitle: One\n---\nfirst body\n');
    drive.addFile(sec, 'Two.md', '---\nid: P2\ntitle: Two\n---\nsecond body\n');
    drive.addFile('root', 'README-for-AI.md', 'ignore me');

    await sync();

    const folders = (await db.nodes.toArray()).filter((x) => x.kind === 'folder');
    expect(folders.map((f) => f.name).sort()).toEqual(['Plans', 'Work']);
    expect(folders.find((f) => f.name === 'Work')!.sidecar?.color).toBe('#336699');
    expect((await pages()).map((p) => p.meta?.title).sort()).toEqual(['One', 'Two']);
    expect(await body((await pageByTitle('One')).id)).toBe('first body\n');
    expect(engine.status.state).toBe('idle');
  });
});

describe('folder details move to .jnote/folders', () => {
  it('moves old _notebook.json / _section.json files out of the folders, keeping colour, order and role', async () => {
    const nb = drive.addFolder('root', 'Work');
    drive.addFile(nb, '_notebook.json', '{"color":"teal","order":2}');
    const sec = drive.addFolder(nb, 'Plans');
    drive.addFile(sec, '_group.json', '{"folders":["Sub"]}');
    drive.addFolder(sec, 'Sub');

    await sync();
    await sync();

    expect(drive.child(nb, '_notebook.json')).toBeUndefined();
    expect(drive.child(sec, '_group.json')).toBeUndefined();
    expect(drive.sidecarOf('root', nb)).toMatchObject({ role: 'notebook', color: 'teal', order: 2 });
    expect(drive.sidecarOf('root', sec)).toMatchObject({ role: 'group', folders: ['Sub'] });
    const work = await db.nodes.get(nb);
    expect(work).toMatchObject({ sidecar: { color: 'teal', order: 2 }, sidecarHome: 'meta', sidecarDirty: false });
    expect(work?.legacySidecarId).toBeUndefined();
    expect((await db.nodes.get(sec))?.role).toBe('group');
  });

  it('a device that synced before the change moves its folders across too', async () => {
    const nb = drive.addFolder('root', 'Work');
    const old = drive.addFile(nb, '_notebook.json', '{"color":"red"}');
    // As left by an older version: the sidecar id points at the in-folder file.
    await db.nodes.put({ id: nb, kind: 'folder', parentId: 'root', name: 'Work', sidecar: { color: 'red' }, sidecarFileId: old, sidecarVersion: '1' });
    await db.setKv('changesToken', await drive.getStartPageToken());
    await sync();
    expect(drive.files.get(old)!.trashed).toBe(true);
    expect(drive.sidecarOf('root', nb)).toMatchObject({ color: 'red' });
  });

  it('reads details another device saved in .jnote/folders, and they win over a stray old file', async () => {
    const nb = drive.addFolder('root', 'Work');
    await sync();
    const dot = drive.child('root', '.jnote')!;
    const dir = drive.child(dot.id, 'folders')!;
    drive.addFile(dir.id, `${nb}.json`, '{"role":"notebook","color":"blue"}');
    drive.addFile(nb, '_notebook.json', '{"color":"red"}'); // an older app version wrote this
    await sync();
    await sync();
    expect((await db.nodes.get(nb))?.sidecar).toEqual({ color: 'blue' });
    expect(drive.child(nb, '_notebook.json')).toBeUndefined();
  });

  it('a renamed folder keeps its details (they are filed by the folder id, not its name)', async () => {
    const nb = await repo.createNotebook('Work');
    await repo.setFolderColor(nb, 'green');
    await sync();
    const id = await db.currentId(nb);
    await repo.renameFolder(id, 'Office');
    await sync();
    expect(drive.sidecarOf('root', id)).toMatchObject({ color: 'green' });
    expect((await db.nodes.get(id))?.sidecar?.color).toBe('green');
  });
});

describe('local changes reach Drive', () => {
  it('creates folders, sidecars and pages with front matter, in the right place', async () => {
    await seeded();
    const work = drive.child('root', 'Work')!;
    const plans = drive.child(work.id, 'Plans')!;
    const file = drive.child(plans.id, 'First.md')!;
    expect(file).toBeTruthy();
    const parsed = parsePage(drive.text(file.id));
    expect(parsed.meta.title).toBe('First');
    expect(parsed.meta.id).toHaveLength(26);
    expect(parsed.body).toBe('Hello **world**\n');
    expect(drive.child(work.id, '_notebook.json')).toBeUndefined(); // details live in .jnote/folders, not in the notebook
    expect(drive.sidecarOf('root', work.id)?.role).toBe('notebook');
    const order = drive.sidecarOf('root', plans.id)!;
    expect(order.pages).toEqual([{ id: parsed.meta.id, level: 0 }]);
    // no temporary ids left behind
    expect((await db.nodes.toArray()).some((x) => isLocalId(x.id))).toBe(false);
    expect(engine.status.pending).toBe(0);
  });

  it('sends edits and renames when the title changes', async () => {
    const p = await seeded();
    await repo.setPageBody(p.id, 'changed text\n');
    await repo.setPageTitle(p.id, 'Renamed page');
    await sync();
    const plans = drive.child(drive.child('root', 'Work')!.id, 'Plans')!;
    expect(drive.child(plans.id, 'First.md')).toBeUndefined();
    const file = drive.child(plans.id, 'Renamed page.md')!;
    expect(parsePage(drive.text(file.id)).body).toBe('changed text\n');
  });

  it('does not re-download its own changes', async () => {
    await seeded();
    drive.calls.length = 0;
    await engine.sync();
    expect(drive.calls).not.toContain('downloadText');
    expect((await pages())[0].loaded).toBe(true);
  });

  it('moves deleted pages to the Drive bin', async () => {
    const p = await seeded();
    await repo.deleteNode(p.id);
    await sync();
    const plans = drive.child(drive.child('root', 'Work')!.id, 'Plans')!;
    expect(drive.child(plans.id, 'First.md')).toBeUndefined();
    expect(await pages()).toHaveLength(0);
  });

  it('a page created and deleted before ever syncing never reaches Drive', async () => {
    const nb = await repo.createNotebook('Temp');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec);
    await repo.deleteNode(pg);
    await sync();
    expect(await pages()).toHaveLength(0);
    expect([...drive.files.values()].some((f) => f.name.endsWith('.md'))).toBe(false);
  });

  it('keeps unique file names for pages with the same title', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    await repo.createPage(sec, 'Notes');
    await repo.createPage(sec, 'Notes');
    await sync();
    const s = drive.child(drive.child('root', 'N')!.id, 'S')!;
    expect(drive.child(s.id, 'Notes.md')).toBeTruthy();
    expect(drive.child(s.id, 'Notes (2).md')).toBeTruthy();
  });

  it('saves subpage indent and order', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const a = await repo.createPage(sec, 'A');
    const b = await repo.createPage(sec, 'B');
    await repo.reorderPage(b, 'indent');
    await sync();
    const s = drive.child(drive.child('root', 'N')!.id, 'S')!;
    const order = drive.sidecarOf('root', s.id)!.pages;
    const idOf = async (id: string) => (await db.nodes.get(id))?.meta?.id;
    expect(order).toEqual([
      { id: (await db.nodes.toArray()).find((x) => x.meta?.title === 'A')!.meta!.id, level: 0 },
      { id: (await db.nodes.toArray()).find((x) => x.meta?.title === 'B')!.meta!.id, level: 1 },
    ]);
    void a; void idOf;
  });
});

describe('changes made outside JNote (e.g. by Claude)', () => {
  it('shows an edited page and tells the editor to reload', async () => {
    const p = await seeded();
    const revBefore = (await db.bodies.get(p.id))!.rev;
    drive.edit(p.id, '---\nid: ' + p.meta!.id + '\ntitle: First\n---\nEdited by Claude\n');
    await sync();
    expect(await body(p.id)).toBe('Edited by Claude\n');
    expect((await db.bodies.get(p.id))!.rev).toBeGreaterThan(revBefore);
  });

  it('picks up a new page, and gives it an id when the file has none', async () => {
    const p = await seeded();
    const newId = drive.addFile(p.parentId, 'From Claude.md', '# Plain note\n\nNo front matter here.\n');
    await sync();
    const added = (await pages()).find((x) => x.id === newId)!;
    expect(added.meta?.id).toHaveLength(26);
    expect(await body(newId)).toBe('# Plain note\n\nNo front matter here.\n');
    // the id was written back to the file so links stay stable
    expect(parsePage(drive.text(newId)).meta.id).toBe(added.meta!.id);
    expect(parsePage(drive.text(newId)).body).toBe('# Plain note\n\nNo front matter here.\n');
  });

  it('picks up a new section folder with pages in it', async () => {
    const p = await seeded();
    const nb = (await db.nodes.get(p.parentId))!.parentId;
    const sec = drive.addFolder(nb, 'Made by AI');
    drive.addFile(sec, 'Idea.md', 'just an idea\n');
    await sync();
    const idea = (await pages()).find((x) => x.name === 'Idea')!;
    expect(idea).toBeTruthy();
    expect(await body(idea.id)).toBe('just an idea\n');
  });

  it('removes a page deleted in Drive', async () => {
    const p = await seeded();
    drive.remove(p.id);
    await sync();
    expect(await pages()).toHaveLength(0);
  });

  it('keeps both versions when a page was edited here and in Drive', async () => {
    const p = await seeded();
    await repo.setPageBody(p.id, 'my offline edit\n');
    drive.edit(p.id, '---\nid: ' + p.meta!.id + '\ntitle: First\n---\ntheir edit\n');
    await sync();

    const all = await pages();
    expect(all).toHaveLength(2);
    const original = all.find((x) => x.id === p.id)!;
    const copy = all.find((x) => x.id !== p.id)!;
    expect(await body(original.id)).toBe('their edit\n');
    expect(copy.meta?.title).toBe('First (conflict 2026-12-03)');
    expect(await body(copy.id)).toBe('my offline edit\n');
    expect(engine.status.notices.join(' ')).toContain('First (conflict 2026-12-03)');
    // the copy was saved to Drive too
    expect(drive.child(p.parentId, 'First (conflict 2026-12-03).md')).toBeTruthy();
  });

  it('restores a page you edited that was deleted in Drive', async () => {
    const p = await seeded();
    await repo.setPageBody(p.id, 'still mine\n');
    drive.remove(p.id);
    await sync();
    const all = await pages();
    expect(all).toHaveLength(1);
    expect(await body(all[0].id)).toBe('still mine\n');
    expect(drive.child(p.parentId, 'First.md')).toBeTruthy();
  });
});

describe('offline', () => {
  it('keeps changes on the device and sends them when back online', async () => {
    const p = await seeded();
    drive.offline = true;
    await repo.setPageBody(p.id, 'written on the train\n');
    await engine.sync();
    expect(engine.status.state).toBe('offline');
    expect(engine.status.pending).toBeGreaterThan(0);
    expect(await body(p.id)).toBe('written on the train\n');

    drive.offline = false;
    await sync();
    expect(engine.status.state).toBe('idle');
    expect(engine.status.pending).toBe(0);
    expect(parsePage(drive.text(p.id)).body).toBe('written on the train\n');
  });

  it('works for a whole new notebook created offline', async () => {
    drive.offline = true;
    const nb = await repo.createNotebook('Trip');
    const sec = await repo.createFolder(nb, 'Plan', 'section');
    const pg = await repo.createPage(sec, 'Day 1');
    await repo.setPageBody(pg, 'packing list\n');
    await engine.sync();
    expect(drive.child('root', 'Trip')).toBeUndefined();

    drive.offline = false;
    await sync();
    const file = drive.child(drive.child(drive.child('root', 'Trip')!.id, 'Plan')!.id, 'Day 1.md')!;
    expect(parsePage(drive.text(file.id)).body).toBe('packing list\n');
  });

  it('a mid-sync failure loses nothing', async () => {
    const nb = await repo.createNotebook('A');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Page');
    await repo.setPageBody(pg, 'text\n');
    const real = drive.createTextFile.bind(drive);
    let calls = 0;
    drive.createTextFile = async (...a) => {
      if (++calls === 3) throw new TypeError('Failed to fetch'); // dies partway through
      return real(...a);
    };
    await engine.sync();
    expect(engine.status.state).toBe('offline');
    drive.createTextFile = real;
    await sync();
    expect(engine.status.pending).toBe(0);
    const s = drive.child(drive.child('root', 'A')!.id, 'S')!;
    expect(parsePage(drive.text(drive.child(s.id, 'Page.md')!.id)).body).toBe('text\n');
    // no duplicates created by the retry
    expect([...drive.files.values()].filter((f) => f.name === 'Page.md')).toHaveLength(1);
  });
});

describe('ids that change when something first syncs', () => {
  it('keeps text typed while the page is being created in Drive', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Live');
    await repo.setPageBody(pg, 'before\n');
    const real = drive.createTextFile.bind(drive);
    let typed = false;
    drive.createTextFile = async (parent, name, content, mime) => {
      if (name === 'Live.md' && !typed) {
        typed = true;
        await repo.setPageBody(pg, 'before and while uploading\n'); // user keeps typing mid-sync
      }
      return real(parent, name, content, mime);
    };
    await sync();
    const s = drive.child(drive.child('root', 'N')!.id, 'S')!;
    expect(parsePage(drive.text(drive.child(s.id, 'Live.md')!.id)).body).toBe('before and while uploading\n');
    expect(engine.status.pending).toBe(0);
  });

  it('edits made with a stale local id still reach the page', async () => {
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Stale');
    await sync(); // pg (a local id) is now a Drive id
    expect(await db.nodes.get(pg)).toBeUndefined();
    await repo.setPageBody(pg, 'typed using the old id\n');
    await repo.setPageTitle(pg, 'Stale renamed');
    await sync();
    const s = drive.child(drive.child('root', 'N')!.id, 'S')!;
    expect(parsePage(drive.text(drive.child(s.id, 'Stale renamed.md')!.id)).body).toBe('typed using the old id\n');
  });

  it('can still find a node through its old id', async () => {
    const nb = await repo.createNotebook('N');
    await sync();
    const now = await db.currentId(nb);
    expect(now).not.toBe(nb);
    expect((await db.nodes.get(now))?.name).toBe('N');
  });
});

describe('attachments', () => {
  const png = () => new Blob(['fake-png-bytes'], { type: 'image/png' });

  it('uploads attached files next to the page and keeps the folder out of the section list', async () => {
    const att = new Attachments(db, drive);
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'With picture');
    const path = await att.add(pg, png(), 'My Photo (1).png');
    await repo.setPageBody(pg, `![photo](${path})\n`);
    await sync();

    const page = await pageByTitle('With picture');
    const section = drive.child(drive.child('root', 'N')!.id, 'S')!;
    const attDir = drive.child(section.id, '_attachments')!;
    const pageDir = drive.child(attDir.id, page.meta!.id!)!;
    const file = drive.child(pageDir.id, 'My-Photo-1.png')!;
    expect(file).toBeTruthy();
    expect(path).toBe(`_attachments/${page.meta!.id}/My-Photo-1.png`);
    expect(await (await drive.downloadBlob(file.id)).text()).toBe('fake-png-bytes');
    expect(engine.status.pending).toBe(0);
    const folders = (await db.nodes.toArray()).filter((x) => x.kind === 'folder').map((f) => f.name);
    expect(folders).not.toContain('_attachments');
  });

  it('a second device downloads an attachment on demand and then has it offline', async () => {
    const att = new Attachments(db, drive);
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'Shared');
    const path = await att.add(pg, png(), 'diagram.png');
    await sync();

    const db2 = new JNoteDB(`test-${++n}-device2`);
    const engine2 = new SyncEngine(db2, drive, 'root');
    await engine2.sync();
    await engine2.hydrate();
    const page = (await db2.nodes.toArray()).find((x) => x.kind === 'page')!;
    const att2 = new Attachments(db2, drive);
    expect(await db2.blobs.count()).toBe(0);

    const blob = await att2.get(path, page.parentId);
    expect(await blob!.text()).toBe('fake-png-bytes');
    drive.offline = true;
    expect(await (await att2.get(path, page.parentId))!.text()).toBe('fake-png-bytes'); // now served from the device
  });

  it('returns nothing, instead of failing, when offline and not downloaded yet', async () => {
    const att = new Attachments(db, drive);
    drive.offline = true;
    expect(await att.get('_attachments/UNKNOWN/x.png', 'whatever')).toBeUndefined();
  });

  it('uploads many pages\' attachments in parallel without duplicating folders', async () => {
    const att = new Attachments(db, drive);
    const nb = await repo.createNotebook('Big');
    const sec = await repo.createFolder(nb, 'S', 'section');
    for (let i = 0; i < 12; i++) {
      const pg = await repo.createPage(sec, `Page ${i}`);
      await att.add(pg, png(), 'a.png');
      await att.add(pg, png(), 'b.png');
    }
    await sync();
    const s = drive.child(drive.child('root', 'Big')!.id, 'S')!;
    expect([...drive.files.values()].filter((f) => f.name === '_attachments' && f.parents.includes(s.id))).toHaveLength(1);
    expect([...drive.files.values()].filter((f) => f.name === 'a.png')).toHaveLength(12);
    expect(await db.blobs.where('dirty').equals(1).count()).toBe(0);
  });

  it('keeps an attachment waiting until its page exists in Drive, then uploads it', async () => {
    const att = new Attachments(db, drive);
    const nb = await repo.createNotebook('N');
    const sec = await repo.createFolder(nb, 'S', 'section');
    const pg = await repo.createPage(sec, 'P');
    await att.add(pg, png(), 'late.png');
    drive.offline = true;
    await engine.sync();
    expect(await db.blobs.where('dirty').equals(1).count()).toBe(1);
    drive.offline = false;
    await sync();
    expect(await db.blobs.where('dirty').equals(1).count()).toBe(0);
    expect([...drive.files.values()].some((f) => f.name === 'late.png')).toBe(true);
  });
});

describe('moving pages', () => {
  it('moves the Drive file, its attachments, and both section orders', async () => {
    const att = new Attachments(db, drive);
    const nb = await repo.createNotebook('N');
    const a = await repo.createFolder(nb, 'A', 'section');
    await repo.createFolder(nb, 'B', 'section');
    const pg = await repo.createPage(a, 'Moves');
    const path = await att.add(pg, new Blob(['png'], { type: 'image/png' }), 'pic.png');
    await repo.setPageBody(pg, `![x](${path})\n`);
    await sync();
    const page = await pageByTitle('Moves');
    const secA = (await db.nodes.toArray()).find((x) => x.name === 'A')!;
    const secB = (await db.nodes.toArray()).find((x) => x.name === 'B')!;

    await repo.movePage(page.id, secB.id);
    await sync();

    const moved = await pageByTitle('Moves');
    expect(moved.parentId).toBe(secB.id);
    expect(drive.files.get(moved.id)!.parents).toEqual([secB.id]);
    const attB = drive.child(secB.id, '_attachments')!;
    expect(drive.child(attB.id, page.meta!.id!)).toBeTruthy();
    expect(drive.child(drive.child(secA.id, '_attachments')!.id, page.meta!.id!)).toBeUndefined();
    const orderA = drive.sidecarOf('root', secA.id)?.pages ?? [];
    const orderB = drive.sidecarOf('root', secB.id)!.pages!;
    expect(orderA).toHaveLength(0);
    expect(orderB.map((e: { id: string }) => e.id)).toEqual([page.meta!.id]);
  });

  it('keeps the page name unique in the new section', async () => {
    const nb = await repo.createNotebook('N');
    const a = await repo.createFolder(nb, 'A', 'section');
    const b = await repo.createFolder(nb, 'B', 'section');
    await repo.createPage(a, 'Same');
    await repo.createPage(b, 'Same');
    await sync();
    const all = await db.nodes.toArray();
    const secA = all.find((x) => x.name === 'A')!;
    const secB = all.find((x) => x.name === 'B')!;
    const first = (await pages()).find((p) => p.name === 'Same' && p.parentId === secA.id)!;
    await repo.movePage(first.id, secB.id);
    await sync();
    expect((await pages()).map((p) => p.name).sort()).toEqual(['Same', 'Same (2)']);
  });
});

describe('sync speed', () => {
  it('uploads a plain edit with one Drive request and no lookup', async () => {
    const pg = await seeded();
    await repo.setPageBody(pg.id, 'changed body\n');
    drive.calls.length = 0;
    await engine.sync();
    expect(drive.calls.filter((c) => c.startsWith('getFile'))).toEqual([]);
    expect(drive.calls.filter((c) => c.startsWith('updateTextFile'))).toHaveLength(1);
    expect(drive.text(pg.id)).toContain('changed body');
  });
});

describe('pinning', () => {
  it('stores pinned in the page file and syncs it', async () => {
    const pg = await seeded();
    await repo.setPagePinned(pg.id, true);
    await sync();
    expect(drive.text(pg.id)).toContain('pinned: true');
    await repo.setPagePinned(pg.id, false);
    await sync();
    expect(drive.text(pg.id)).not.toContain('pinned');
  });
});

describe('merging simultaneous edits', () => {
  it('combines edits to different paragraphs instead of making a conflict copy', async () => {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const text = (a: string, b: string) => `---\nid: M1\ntitle: Plan\n---\n${a}\n\nmiddle\n\n${b}\n`;
    const pid = drive.addFile(sec, 'Plan.md', text('top one', 'bottom one'));
    await sync();
    const pg = await pageByTitle('Plan');
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n');
    drive.edit(pid, text('top one', 'bottom REMOTE'));
    await sync();
    const all = await pages();
    expect(all).toHaveLength(1); // no "(conflict …)" copy
    const merged = await body(all[0].id);
    expect(merged).toContain('top LOCAL');
    expect(merged).toContain('bottom REMOTE');
    expect(drive.text(pid)).toContain('top LOCAL');
    expect(drive.text(pid)).toContain('bottom REMOTE');
  });
  it('keeps the other device\'s edit when typing is saved just after it arrived (open page)', async () => {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const text = (a: string, b: string) => `---\nid: M3\ntitle: Plan\n---\n${a}\n\nmiddle\n\n${b}\n`;
    const pid = drive.addFile(sec, 'Plan.md', text('top one', 'bottom one'));
    await sync();
    const pg = await pageByTitle('Plan');
    drive.edit(pid, text('top one', 'bottom REMOTE'));
    await engine.sync(); // the pull sees the new version; the open editor has not saved its typing yet
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n'); // editor flushes its pending text
    await sync();
    const all = await pages();
    expect(all).toHaveLength(1);
    expect(drive.text(pid)).toContain('top LOCAL');
    expect(drive.text(pid)).toContain('bottom REMOTE');
    expect(await body(all[0].id)).toContain('bottom REMOTE');
    expect(all[0].loaded).toBe(true);
  });
  it('pinning or moving a page that is not downloaded yet never wipes its text in Drive', async () => {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const other = drive.addFolder(nb, 'Other');
    const pid = drive.addFile(sec, 'Plan.md', '---\nid: M4\ntitle: Plan\n---\nprecious text\n');
    await engine.sync(); // listed, not downloaded yet (no hydrate)
    const pg = await pageByTitle('Plan');
    expect(pg.loaded).toBe(false);
    await repo.setPagePinned(pg.id, true);
    await repo.movePage(pg.id, other);
    await sync();
    const text = drive.text(pid);
    expect(text).toContain('precious text');
    expect(text).toContain('id: M4');
    expect(text).toContain('pinned: true');
    expect(drive.files.get(pid)!.parents).toEqual([other]);
  });
  it('still keeps both versions when the same lines clash', async () => {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const pid = drive.addFile(sec, 'Plan.md', '---\nid: M2\ntitle: Plan\n---\nbudget 10\n');
    await sync();
    const pg = await pageByTitle('Plan');
    await repo.setPageBody(pg.id, 'budget 11\n');
    drive.edit(pid, '---\nid: M2\ntitle: Plan\n---\nbudget 12\n');
    await sync();
    expect((await pages()).map((p) => p.meta?.title).sort()).toEqual(['Plan', expect.stringContaining('conflict')].sort());
  });
});

describe('no edit lost to a save from another device', () => {
  const text = (a: string, b: string, extra = '') => `---\nid: R1\ntitle: Plan\n${extra}---\n${a}\n\nmiddle\n\n${b}\n`;
  async function setup() {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const other = drive.addFolder(nb, 'Other');
    const pid = drive.addFile(sec, 'Plan.md', text('top one', 'bottom one'));
    await sync();
    return { pid, sec, other, pg: await pageByTitle('Plan') };
  }
  /** Another device saves `content` right before our upload, after our pull (the gap a one-request save leaves). */
  const slipIn = (pid: string, content: string) => {
    drive.beforeCall = (call) => {
      if (call !== 'updateTextFile') return;
      drive.beforeCall = undefined;
      drive.edit(pid, content);
    };
  };

  it('merges back a save that our upload landed on top of', async () => {
    const { pid, pg } = await setup();
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n');
    slipIn(pid, text('top one', 'bottom REMOTE'));
    await sync();
    expect(await pages()).toHaveLength(1);
    expect(drive.text(pid)).toContain('top LOCAL');
    expect(drive.text(pid)).toContain('bottom REMOTE');
    expect(await body(pg.id)).toContain('bottom REMOTE');
    expect(engine.status.notices.join(' ')).toContain('same moment');
  });
  it('keeps the other save as a conflict page when it changed the same lines', async () => {
    const { pid, pg } = await setup();
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n');
    slipIn(pid, text('top REMOTE', 'bottom one'));
    await sync();
    const copy = (await pages()).find((p) => p.meta?.title?.includes('conflict'))!;
    expect(copy).toBeTruthy();
    expect(await body(copy.id)).toContain('top REMOTE');
    expect(drive.text(pid)).toContain('top LOCAL');
  });
  it('does not look at revisions on an ordinary save', async () => {
    const { pg } = await setup();
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n');
    drive.calls = [];
    await sync();
    expect(drive.calls).not.toContain('listRevisions');
  });
  it('keeps a rename, pin and move made on the other device when merging', async () => {
    const { pid, pg, other } = await setup();
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom one\n');
    const f = drive.files.get(pid)!;
    f.name = 'Plan v2.md';
    f.parents = [other];
    drive.edit(pid, text('top one', 'bottom REMOTE', 'pinned: true\n').replace('title: Plan', 'title: Plan v2'));
    await sync();
    const all = await pages();
    expect(all).toHaveLength(1);
    expect(all[0].meta?.title).toBe('Plan v2');
    expect(all[0].meta?.pinned).toBe(true);
    expect(all[0].parentId).toBe(other);
    expect(drive.files.get(pid)!.name).toBe('Plan v2.md');
    expect(drive.files.get(pid)!.parents).toEqual([other]);
    expect(drive.text(pid)).toContain('top LOCAL');
    expect(drive.text(pid)).toContain('title: Plan v2');
  });
  it('a tag removed on the other device stays removed', async () => {
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const t = (tags: string, b: string) => `---\nid: R2\ntitle: Plan\ntags: [${tags}]\n---\ntop\n\nmiddle\n\n${b}\n`;
    const pid = drive.addFile(sec, 'Plan.md', t('a, b', 'bottom'));
    await sync();
    const pg = await pageByTitle('Plan');
    await repo.setPageBody(pg.id, 'top LOCAL\n\nmiddle\n\nbottom\n');
    drive.edit(pid, t('a', 'bottom REMOTE'));
    await sync();
    expect((await pageByTitle('Plan')).meta?.tags).toEqual(['a']);
  });
});

describe('promote and demote folders', () => {
  it('moves a folder in Drive with its contents, and back up again', async () => {
    const a = await repo.createNotebook('Alpha');
    const b = await repo.createNotebook('Beta');
    const pg = await repo.createPage(b, 'Note');
    await repo.setPageBody(pg, 'x\n');
    await sync();
    // Beta is the second notebook: demote nests it inside Alpha
    expect(await repo.demoteFolder(b)).toBe(true);
    await sync();
    const alpha = drive.child('root', 'Alpha')!;
    expect(drive.child('root', 'Beta')).toBeFalsy();
    const beta = drive.child(alpha.id, 'Beta')!;
    expect(drive.child(beta.id, 'Note.md')).toBeTruthy();
    expect((await db.nodes.toArray()).some((x) => x.name === 'Beta' && x.parentId === alpha.id)).toBe(true);
    // the first folder cannot be demoted, a notebook cannot be promoted
    expect(await repo.demoteFolder(a)).toBe(false);
    expect(await repo.promoteFolder(a)).toBe(false);
    // promote brings it back to the top
    expect(await repo.promoteFolder(b)).toBe(true);
    await sync();
    expect(drive.child('root', 'Beta')).toBeTruthy();
    expect(drive.child(alpha.id, 'Beta')).toBeFalsy();
  });

  it('never moves a folder into itself', async () => {
    const a = await repo.createNotebook('Alpha');
    const c = await repo.createFolder(a, 'Child', 'section');
    expect(await repo.moveFolder(a, c)).toBe(false);
  });
});
