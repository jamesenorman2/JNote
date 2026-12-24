import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from '../store/db';
import { Attachments } from '../store/attachments';
import { SyncEngine } from '../sync/engine';
import { attachmentRefs } from '../model/attachments';
import { parsePlan, type TidyPlan } from './plan';
import { applyTidy, previewTidy, undoTidy, type TidyDeps } from './tidy';

let n = 0;
let drive: FakeDrive, db: JNoteDB, engine: SyncEngine, files: Attachments, deps: TidyDeps;
const ids: Record<string, string> = {};

const page = (folder: string, name: string, body: string, title = name) => (ids[name] = drive.addFile(folder, `${name}.md`, `---\nid: P-${name}\ntitle: ${title}\nmodified: 2025-01-01\n---\n${body}\n`));
const LONG = 'Heat the oil in a large pan\n\nAdd the onions and fry until golden\n\nStir in the spices and cook for a minute';

/** Every note in Drive as "folder/path/Name" -> text, leaving out app data. */
function inDrive(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of drive.files.values()) {
    if (!f.name.endsWith('.md') || f.trashed) continue;
    const names: string[] = [];
    for (let p = drive.files.get(f.parents[0]); p && p.id !== 'root'; p = drive.files.get(p.parents[0])) names.unshift(p.name);
    if (names[0] !== '.jnote') out[[...names, f.name.slice(0, -3)].join('/')] = f.content;
  }
  return out;
}
const sync = async () => {
  for (let i = 0; i < 3; i++) {
    await engine.sync();
    await engine.hydrate();
  }
};

beforeEach(async () => {
  drive = new FakeDrive();
  const work = drive.addFolder('root', 'Handbook');
  const doors = drive.addFolder(work, 'Doors');
  const doors2 = drive.addFolder(work, 'New Section 1');
  const misc = drive.addFolder('root', 'Organise');
  const cars = drive.addFolder(misc, 'My cars');
  ids.lists = drive.addFolder(misc, 'Lists');
  ids.work = work;
  const pics = drive.addFolder(drive.addFolder(doors2, '_attachments'), 'P-Locks two');
  drive.addFile(pics, 'lock.png', 'PICTURE');
  page(doors, 'Locks', 'Maglocks need a release\n\nCheck the holding force');
  page(doors2, 'Locks two', 'Check the holding force\n\nStrike locks need power\n\n![lock](_attachments/P-Locks%20two/lock.png)');
  page(doors2, 'Hinges', 'Three hinges per door');
  page(cars, 'Peugeot', 'First car');
  page(cars, 'Curry', LONG);
  page(doors, 'Curry again', LONG);
  page(ids.lists, 'Private', LONG);
  page(misc, 'Untitled', '');
  page(misc, 'Untitled (2)', 'Ring the dentist about Tuesday', 'Untitled');
  db = new JNoteDB(`tidy-${++n}`);
  engine = new SyncEngine(db, drive, 'root');
  files = new Attachments(db, drive);
  deps = { db, rootId: 'root', file: (p, s) => files.get(p, s), exclusive: (f) => engine.exclusive(f), onChange: () => {} };
  await sync();
});

const plan = (): TidyPlan => parsePlan(JSON.stringify({
  id: 't1',
  notebooks: [{ name: 'Security' }, { name: 'Family', about: 'Home' }, { name: 'Personal' }],
  folders: [
    { from: ids.work, to: 'Security' },
    { from: 'Security/New Section 1', to: 'Security/Doors' },
    { from: 'Organise/My cars', to: 'Family/Cars' },
    { from: 'Organise', to: 'Personal' },
    { from: 'Not there', to: 'Security/Nothing' },
  ],
  pages: [{ id: ids.Peugeot, title: 'First car: Peugeot' }, { id: ids.Hinges, to: 'Security/Hardware' }, { id: ids.Private, to: 'Family' }],
  merges: [{ ids: [ids.Locks, ids['Locks two']], title: 'Locks' }],
  leave: [ids.lists],
}))!;

describe('tidy-up', () => {
  it('previews without changing anything', async () => {
    const before = await db.nodes.toArray();
    const p = await previewTidy(deps, plan());
    expect(p.merges.map((m) => [m.titles.sort(), m.same])).toEqual([[['Locks', 'Locks two'], false], [['Curry', 'Curry again'], true]]);
    expect(p.empty).toEqual([ids.Untitled]);
    expect(p.naming).toEqual([{ id: ids['Untitled (2)'], title: 'Ring the dentist about Tuesday' }]);
    expect(await db.nodes.toArray()).toEqual(before);
  });

  it('moves, names and combines, keeps every original, and leaves the protected folder alone', async () => {
    const before = inDrive();
    const r = await applyTidy(deps, await previewTidy(deps, plan()));
    expect(r).toMatchObject({ combined: 1, copies: 1, setAside: 1, skipped: [] });
    await sync();
    const after = inDrive();
    expect(Object.keys(after).sort()).toEqual([
      'Before tidy-up/Combined notes/Locks', 'Before tidy-up/Combined notes/Locks two', 'Before tidy-up/Empty notes/Untitled',
      'Before tidy-up/Second copies/Curry again', 'Family/Cars/First car Peugeot',
      'Personal/Lists/Private', 'Personal/Ring the dentist about Tuesday', 'Security/Doors/Locks', 'Security/Hardware/Hinges',
      'Family/Cars/Curry',
    ].sort());
    expect(after['Personal/Lists/Private']).toBe(before['Organise/Lists/Private']);
    const made = after['Security/Doors/Locks'];
    for (const t of ['Maglocks need a release', 'Check the holding force', 'Strike locks need power', 'From “Locks two”']) expect(made.split(t).length).toBe(2);
    // The picture was copied to the new note, and the original still has its own.
    const node = (await db.nodes.toArray()).find((x) => x.meta?.title === 'Locks' && x.name === 'Locks' && x.meta.id !== 'P-Locks')!;
    const [ref] = attachmentRefs(made);
    await db.blobs.clear();
    expect(await (await files.get(ref, node.parentId))!.text()).toBe('PICTURE');
    const old = (await db.nodes.get(ids['Locks two']))!;
    await db.blobs.clear();
    expect(await (await files.get('_attachments/P-Locks%20two/lock.png', old.parentId))!.text()).toBe('PICTURE');
    expect(engine.status.pending).toBe(0);
  });

  it('can be undone after it has synced', async () => {
    const before = inDrive();
    await applyTidy(deps, await previewTidy(deps, plan()));
    await sync();
    await undoTidy(deps);
    await sync();
    const tidy = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.trim()]));
    expect(tidy(inDrive())).toEqual(tidy(before));
    expect((await db.nodes.toArray()).filter((x) => x.kind === 'folder').map((x) => x.name).sort()).toEqual(['Doors', 'Handbook', 'Lists', 'My cars', 'New Section 1', 'Organise']);
  });

  it('leaves later changes by hand alone when run again, but still files late arrivals', async () => {
    const pl = { ...plan(), folders: [...plan().folders, { from: 'Late/Doors', to: 'Security/Doors' }] };
    await applyTidy(deps, await previewTidy(deps, pl));
    await sync();
    const cars = (await db.nodes.toArray()).find((x) => x.name === 'Cars')!;
    await db.nodes.update(cars.id, { name: 'Motors', dirty: 'update' });
    page(drive.addFolder(drive.addFolder('root', 'Late'), 'Doors'), 'Handles', 'Lever handles on both sides');
    await sync();
    const again = await previewTidy(deps, pl);
    expect(again).toMatchObject({ foldersMoving: 1, pagesMoving: 0, merges: [], empty: [], naming: [] });
    await applyTidy(deps, again);
    await sync();
    const now = Object.keys(inDrive());
    expect(now).toContain('Security/Doors/Handles');
    expect(now).toContain('Family/Motors/First car Peugeot');
  });

  it('keeps edits made after the tidy-up when it is undone', async () => {
    await applyTidy(deps, await previewTidy(deps, plan()));
    await sync();
    const b = (await db.bodies.get(ids.Hinges))!;
    await db.bodies.put({ ...b, body: 'Four hinges\n' });
    await db.nodes.update(ids.Hinges, { dirty: 'update' });
    await undoTidy(deps);
    await sync();
    expect(inDrive()['Handbook/New Section 1/Hinges']).toContain('Four hinges');
  });

  it('gives the same result however often the connection drops part-way', async () => {
    await applyTidy(deps, await previewTidy(deps, plan()));
    const strip = (o: Record<string, string>) => Object.keys(o).sort();
    let left = 3;
    for (let round = 0; round < 60; round++) {
      let calls = 0;
      const allow = left++;
      drive.beforeCall = () => { if (++calls > allow) throw new TypeError('Failed to fetch'); };
      await engine.sync();
      await engine.hydrate();
    }
    drive.beforeCall = undefined;
    await sync();
    expect(strip(inDrive())).toHaveLength(10);
    expect(strip(inDrive()).join()).not.toContain('conflict');
    await db.blobs.clear();
    const old = (await db.nodes.get(ids['Locks two']))!;
    expect(await (await files.get('_attachments/P-Locks%20two/lock.png', old.parentId))!.text()).toBe('PICTURE');
    for (const f of drive.files.values()) expect([...drive.files.values()].filter((x) => x.name === '_attachments' && x.parents[0] === f.id && !x.trashed).length).toBeLessThan(2);
  });

  it('skips an unticked pair and a note whose picture cannot be fetched', async () => {
    const p = await previewTidy(deps, plan());
    deps.file = async () => undefined;
    const r = await applyTidy(deps, p, new Set(p.merges.filter((m) => m.same).map((m) => m.key)));
    expect(r).toMatchObject({ combined: 0, copies: 0, skipped: ['Locks'] });
    await sync();
    expect(Object.keys(inDrive()).filter((k) => /Locks/.test(k)).sort()).toEqual(['Security/Doors/Locks', 'Security/Doors/Locks two']);
  });

  it('ignores a file that is not a plan', () => {
    expect(parsePlan('nope')).toBeUndefined();
    expect(parsePlan('[]')).toBeUndefined();
    expect(parsePlan('{"id":"x","folders":[{"from":"a","to":".jnote/x"},7],"pages":"no"}')).toMatchObject({ folders: [], pages: [] });
  });
});
