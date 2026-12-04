// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import { JNoteDB } from '../../store/db';
import { Attachments } from '../../store/attachments';
import { SyncEngine } from '../../sync/engine';
import { parsePage } from '../../model/page';
import { fileKey, reportMarkdown, runImport, type DumpSource } from './apply';

const NS = 'xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote"';
const hier = `<one:Notebooks ${NS}><one:Notebook name="Work" ID="{n}" color="#336699">
  <one:SectionGroup name="Clients" ID="{g}"><one:Section name="Acme" ID="{s}" color="#ff0000">
    <one:Page ID="{p1}" name="Top" pageLevel="1"/><one:Page ID="{p2}" name="Child" pageLevel="2"/><one:Page ID="{p3}" name="Lost" pageLevel="1"/>
  </one:Section></one:SectionGroup></one:Notebook></one:Notebooks>`;
const page = (title: string, oes: string) =>
  `<one:Page ${NS} ID="x" name="${title}" dateTime="2020-01-02T03:04:05.000Z"><one:Title><one:OE><one:T><![CDATA[${title}]]></one:T></one:OE></one:Title>
   <one:Outline><one:Position x="36" y="86"/><one:Size width="1" height="1"/><one:OEChildren>${oes}</one:OEChildren></one:Outline></one:Page>`;
const T = (t: string) => `<one:OE><one:T><![CDATA[${t}]]></one:T></one:OE>`;

const pages: Record<string, string> = {
  '{p1}': page('Top', T('hello') + `<one:OE><one:Image format="png" alt="pic"><one:CallbackID callbackID="{cb1}"/><one:Size width="1" height="1"/></one:Image></one:OE>`),
  '{p2}': page('Child', T('child text')),
};
const src: DumpSource = {
  hierarchyXml: async () => hier,
  pageXml: async (id) => pages[id],
  binary: async (pid, cb) => (pid === '{p1}' && cb === '{cb1}' ? new Blob(['png-bytes'], { type: 'image/png' }) : undefined),
};

let n = 0;
let db: JNoteDB, drive: FakeDrive;
beforeEach(() => {
  db = new JNoteDB(`imp-${++n}`);
  drive = new FakeDrive();
});

describe('picture quality', () => {
  it('stores each picture byte for byte, with no re-encoding or resizing', async () => {
    const bytes = new Uint8Array(4096).map((_, i) => (i * 37 + 11) % 256); // stands in for a real PNG
    const withBytes: DumpSource = { ...src, binary: async (pid, cb) => (pid === '{p1}' && cb === '{cb1}' ? new Blob([bytes], { type: 'image/png' }) : undefined) };
    const given: Blob[] = [];
    const store = { addForPageId: async (_p: string, data: Blob, name: string) => { given.push(data); return name; } };
    await runImport(db, store, withBytes, { rootId: 'root' });
    expect(given).toHaveLength(1);
    expect(given[0].type).toBe('image/png');
    const read = (b: Blob) => new Promise<Uint8Array>((res, rej) => { const f = new FileReader(); f.onload = () => res(new Uint8Array(f.result as ArrayBuffer)); f.onerror = () => rej(f.error); f.readAsArrayBuffer(b); });
    expect(await read(given[0])).toEqual(bytes);
  });
});

describe('runImport', () => {
  it('imports the tree, keeps order and levels, and reports the page missing from the export', async () => {
    const att = new Attachments(db, drive);
    const r = await runImport(db, att, src, { rootId: 'root' });
    expect(r.expectedPages).toBe(3);
    expect(r.pages.map((p) => p.status)).toEqual(['ok', 'ok', 'not-exported']);

    const nodes = await db.nodes.toArray();
    const sec = nodes.find((x) => x.name === 'Acme')!;
    expect(sec.role).toBe('section');
    expect(sec.sidecar?.color).toBe('#ff0000');
    expect(sec.sidecar?.pages?.map((p) => p.level)).toEqual([0, 1]);
    const top = nodes.find((x) => x.meta?.title === 'Top')!;
    expect(top.meta?.onenote_id).toBe('{p1}');
    const body = (await db.bodies.get(top.id))!.body;
    expect(body).toContain(`![pic](_attachments/${top.meta!.id}/image-1.png)`);
    expect((await db.blobs.toArray()).length).toBe(1);
    expect(reportMarkdown(r)).toContain('Not in the export | 1');
  });

  it('is safe to run twice', async () => {
    const att = new Attachments(db, drive);
    await runImport(db, att, src, { rootId: 'root' });
    const r2 = await runImport(db, att, src, { rootId: 'root' });
    expect(r2.pages.filter((p) => p.status === 'already-imported')).toHaveLength(2);
    expect((await db.nodes.toArray()).filter((x) => x.kind === 'page')).toHaveLength(2);
    expect((await db.nodes.toArray()).filter((x) => x.name === 'Acme')).toHaveLength(1);
  });

  it('uploads to Drive through the normal sync, with attachments', async () => {
    const att = new Attachments(db, drive);
    await runImport(db, att, src, { rootId: 'root' });
    const engine = new SyncEngine(db, drive, 'root');
    await engine.sync();
    await engine.sync();
    const nb = drive.child('root', 'Work')!;
    const sec = drive.child(drive.child(nb.id, 'Clients')!.id, 'Acme')!;
    const file = drive.child(sec.id, 'Top.md')!;
    const parsed = parsePage(await drive.downloadText(file.id));
    expect(parsed.meta.onenote_id).toBe('{p1}');
    expect(drive.child(drive.child(sec.id, '_attachments')!.id, parsed.meta.id!)).toBeTruthy();
    expect(JSON.parse(await drive.downloadText(drive.child(sec.id, '_section.json')!.id)).pages).toHaveLength(2);
  });
});

describe('fileKey', () => {
  it('makes safe names from OneNote ids', () => expect(fileKey('{ABC-1}{1}{B0}')).toBe('_ABC-1__1__B0_'));
});

describe('scale', () => {
  it('imports 1000 pages in a reasonable time and stays idempotent', async () => {
    const ps = Array.from({ length: 1000 }, (_, i) => `<one:Page ID="{q${i}}" name="Page ${i}" pageLevel="1"/>`).join('');
    const h = `<one:Notebooks ${NS}><one:Notebook name="Big" ID="{b}"><one:Section name="S" ID="{s}">${ps}</one:Section></one:Notebook></one:Notebooks>`;
    const big: DumpSource = { hierarchyXml: async () => h, pageXml: async (id) => page(id, T('text ' + id)), binary: async () => undefined };
    const t0 = Date.now();
    const r = await runImport(db, new Attachments(db, drive), big, { rootId: 'root' });
    expect(r.pages.filter((p) => p.status === 'ok')).toHaveLength(1000);
    expect(Date.now() - t0).toBeLessThan(60_000);
    const r2 = await runImport(db, new Attachments(db, drive), big, { rootId: 'root' });
    expect(r2.pages.every((p) => p.status === 'already-imported')).toBe(true);
  }, 120_000);
});

describe('canvas import', () => {
  it('imports side-by-side outlines as a canvas page with positions and block separators', async () => {
    const outline = (t: string, x: number, y: number) =>
      `<one:Outline><one:Position x="${x}" y="${y}"/><one:Size width="300" height="120"/><one:OEChildren>${T(t)}</one:OEChildren></one:Outline>`;
    const cx = `<one:Page ${NS} ID="x" name="Board"><one:Title><one:OE><one:T><![CDATA[Board]]></one:T></one:OE></one:Title>${outline('left box', 36, 86)}${outline('right box', 500, 90)}</one:Page>`;
    const h = `<one:Notebooks ${NS}><one:Notebook name="N" ID="{b}"><one:Section name="S" ID="{s}"><one:Page ID="{c1}" name="Board" pageLevel="1"/></one:Section></one:Notebook></one:Notebooks>`;
    const s: DumpSource = { hierarchyXml: async () => h, pageXml: async () => cx, binary: async () => undefined };
    await runImport(db, new Attachments(db, drive), s, { rootId: 'root' });
    const node = (await db.nodes.toArray()).find((x) => x.meta?.title === 'Board')!;
    expect(node.meta?.layout).toBe('canvas');
    expect(node.meta?.canvas).toEqual([[24, 24, 300, 120], [488, 28, 300, 120]]);
    const body = (await db.bodies.get(node.id))!.body;
    expect(body).toBe('left box\n\n<!-- block -->\n\nright box\n');
  });
});
