// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB, type NodeRec } from './db';
import { Attachments } from './attachments';
import { SyncEngine } from '../sync/engine';
import { runImport, type DumpSource } from '../import/onenote/apply';
import { restoreStrays, sortPages } from './strays';

const NS = 'xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote"';
const page = (t: string) => `<one:Page ${NS} ID="x" name="${t}"><one:Title><one:OE><one:T><![CDATA[${t}]]></one:T></one:OE></one:Title><one:Outline><one:OEChildren><one:OE><one:T><![CDATA[${t} text]]></one:T></one:OE></one:OEChildren></one:Outline></one:Page>`;
const src: DumpSource = {
  hierarchyXml: async () => `<one:Notebooks ${NS}><one:Notebook name="House" ID="{n}"><one:Section name="Solar" ID="{s}"><one:Page ID="{s}{1}{a}" name="Panels" pageLevel="1"/><one:Page ID="{s}{1}{b}" name="Battery" pageLevel="1"/></one:Section></one:Notebook></one:Notebooks>`,
  pageXml: async (id) => page(id.endsWith('{a}') ? 'Panels' : 'Battery'),
  binary: async () => undefined,
};
/** A page left behind by an import that broke off: its folder no longer exists under that id. */
const stray = (id: string, oid: string, title: string, parentId = 'local-gone'): NodeRec => ({ id: `local-${id}`, kind: 'page', parentId, name: title, loaded: true, dirty: 'create', meta: { id: `P-${id}`, title, onenote_id: oid } });

let n = 0;
let db: JNoteDB, drive: FakeDrive, engine: SyncEngine, att: Attachments;
beforeEach(() => {
  db = new JNoteDB(`strays-${++n}`);
  drive = new FakeDrive();
  engine = new SyncEngine(db, drive, 'root');
  att = new Attachments(db, drive);
});
const add = async (x: NodeRec) => { await db.nodes.put(x); await db.bodies.put({ id: x.id, body: `${x.name} text\n`, rev: 1 }); };
const inDrive = () => [...drive.files.values()].filter((f) => f.name.endsWith('.md')).map((f) => f.name).sort();

describe('notes cut off from the library', () => {
  it('are imported again rather than skipped as "already imported"', async () => {
    await add(stray('1', '{s}{1}{a}', 'Panels'));
    const r = await runImport(db, att, src, { rootId: 'root' });
    expect(r.pages.map((p) => p.status)).toEqual(['ok', 'ok']);
    expect((await sortPages(db, 'root')).strays).toEqual([]);
    await engine.sync();
    expect(inDrive()).toEqual(['Battery.md', 'Panels.md']);
    expect((await runImport(db, att, src, { rootId: 'root' })).pages.map((p) => p.status)).toEqual(['already-imported', 'already-imported']);
  });

  it('are imported again if the earlier copy is in the bin', async () => {
    await runImport(db, att, src, { rootId: 'root' });
    await engine.sync();
    const book = (await db.nodes.toArray()).find((x) => x.name === 'House')!;
    await db.nodes.update(book.id, { dirty: 'trash' });
    const r = await runImport(db, att, src, { rootId: 'root' });
    expect(r.pages.map((p) => p.status)).toEqual(['ok', 'ok']);
  });

  it('can be put back: beside their section if it is there, otherwise in Recovered notes', async () => {
    await runImport(db, att, { ...src, hierarchyXml: async () => (await src.hierarchyXml()).replace(/<one:Page ID="\{s\}\{1\}\{b\}"[^>]*>/, '') }, { rootId: 'root' });
    await engine.sync();
    await add(stray('2', '{s}{1}{b}', 'Battery'));
    await add(stray('3', '{t}{1}{a}', 'Boiler', 'local-other'));
    await add(stray('4', '{t}{1}{b}', 'Pump', 'local-other'));
    expect((await sortPages(db, 'root')).strays).toHaveLength(3);
    expect(await restoreStrays(db, 'root')).toBe(3);
    await engine.sync();
    expect(inDrive()).toEqual(['Battery.md', 'Boiler.md', 'Panels.md', 'Pump.md']);
    const by = async (t: string) => (await db.nodes.toArray()).find((x) => x.name === t)!;
    expect((await by('Battery')).parentId).toBe((await by('Panels')).parentId);
    expect((await by('Pump')).parentId).toBe((await by('Boiler')).parentId);
    expect((await sortPages(db, 'root')).strays).toEqual([]);
    expect(await restoreStrays(db, 'root')).toBe(0);
  });

  it('join up by themselves when their folder only changed id', async () => {
    const book: NodeRec = { id: 'local-book', kind: 'folder', parentId: 'root', name: 'House', role: 'notebook', dirty: 'create', sidecar: {} };
    await db.nodes.put(book);
    await engine.sync();
    await add(stray('5', '{s}{1}{a}', 'Panels', 'local-book')); // saved with the old id a moment too late
    await engine.sync();
    expect(inDrive()).toEqual(['Panels.md']);
  });
});
