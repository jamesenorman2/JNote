// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeDrive } from '../../test/fakeDrive';
import { JNoteDB } from '../../store/db';
import { Attachments } from '../../store/attachments';
import { SyncEngine } from '../../sync/engine';
import { runImport, type DumpSource } from './apply';
import { pickSpotCheck, verifyImport, verifyMarkdown, wordCoverage } from './verify';

const NS = 'xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote"';
const hier = `<one:Notebooks ${NS}><one:Notebook name="Work" ID="{n}"><one:Section name="Acme" ID="{s}">
  <one:Page ID="{p1}" name="Top" pageLevel="1"/><one:Page ID="{p2}" name="Child" pageLevel="2"/><one:Page ID="{p3}" name="Lost" pageLevel="1"/>
</one:Section></one:Notebook></one:Notebooks>`;
const page = (title: string, oes: string) =>
  `<one:Page ${NS} ID="x" name="${title}"><one:Title><one:OE><one:T><![CDATA[${title}]]></one:T></one:OE></one:Title>
   <one:Outline><one:Position x="1" y="1"/><one:Size width="1" height="1"/><one:OEChildren>${oes}</one:OEChildren></one:Outline></one:Page>`;
const T = (t: string) => `<one:OE><one:T><![CDATA[${t}]]></one:T></one:OE>`;
const pages: Record<string, string> = {
  '{p1}': page('Top', T('quarterly budget review with the finance team') + `<one:OE><one:Image format="png"><one:CallbackID callbackID="{cb}"/><one:Size width="1" height="1"/></one:Image></one:OE>`),
  '{p2}': page('Child', T('child page text')),
};
const src: DumpSource = {
  hierarchyXml: async () => hier,
  pageXml: async (id) => pages[id],
  binary: async (pid, cb) => (pid === '{p1}' && cb === '{cb}' ? new Blob(['png'], { type: 'image/png' }) : undefined),
};

let n = 0;
let db: JNoteDB, drive: FakeDrive, engine: SyncEngine;
beforeEach(() => {
  db = new JNoteDB(`ver-${++n}`);
  drive = new FakeDrive();
  engine = new SyncEngine(db, drive, 'root');
});
const imp = () => runImport(db, new Attachments(db, drive), src, { rootId: 'root' });

describe('wordCoverage', () => {
  it('counts repeated words and ignores markdown punctuation', () => {
    const xml = `<one:Page ${NS}><one:Outline><one:OEChildren>${T('red red blue')}</one:OEChildren></one:Outline></one:Page>`;
    expect(wordCoverage(xml, '**red** blue')).toEqual({ total: 3, matched: 2 });
    expect(wordCoverage(xml, 'red red blue extra')).toEqual({ total: 3, matched: 3 });
  });
});

describe('verifyImport', () => {
  it('is not ready before sync, and flags the page missing from the export', async () => {
    await imp();
    const r = await verifyImport(db, src, { rootId: 'root' });
    expect(r.expected).toEqual({ notebooks: 1, sections: 1, pages: 3 });
    expect(r.imported).toBe(2);
    expect(r.notExported).toBe(1);
    expect(r.unsynced.pages).toBe(2);
    expect(r.unsynced.files).toBe(1);
    expect(r.ready).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/missing from the export/);
    expect(verifyMarkdown(r)).toContain('NOT ready');
  });

  it('after sync, with every page exported, it is ready and Drive agrees', async () => {
    const all: DumpSource = { ...src, pageXml: async (id) => pages[id] ?? page('Lost', T('lost words here')) };
    await runImport(db, new Attachments(db, drive), all, { rootId: 'root' });
    await engine.sync(); await engine.sync();
    const r = await verifyImport(db, all, { rootId: 'root', drive });
    expect(r.reasons).toEqual([]);
    expect(r.ready).toBe(true);
    expect(r.driveChecked).toBe(true);
    expect(pickSpotCheck(r, 2, () => 0.5)).toHaveLength(2);
    expect(verifyMarkdown(r, { '{p1}': 'ok', '{p2}': 'problem' })).toMatch(/READY[\s\S]*\[x\][\s\S]*PROBLEM/);
  });

  it('catches text that went missing, a missing attachment, a wrong level and a page Drive lacks', async () => {
    const all: DumpSource = { ...src, pageXml: async (id) => pages[id] ?? page('Lost', T('lost words here')) };
    await runImport(db, new Attachments(db, drive), all, { rootId: 'root' });
    await engine.sync(); await engine.sync();
    const top = (await db.nodes.toArray()).find((x) => x.meta?.onenote_id === '{p1}')!;
    await db.bodies.put({ id: top.id, body: 'quarterly only\n', rev: 9 });
    await db.blobs.clear();
    const sec = (await db.nodes.toArray()).find((x) => x.name === 'Acme')!;
    await db.nodes.put({ ...sec, sidecar: { ...sec.sidecar, pages: sec.sidecar!.pages!.map((p) => ({ ...p, level: 0 })) } });
    drive.remove((await db.nodes.toArray()).find((x) => x.meta?.onenote_id === '{p2}')!.id);

    const r = await verifyImport(db, all, { rootId: 'root', drive });
    const byTitle = (t: string) => r.checks.find((c) => c.title === t)!;
    expect(byTitle('Top').problems.join(' ')).toMatch(/words/);
    expect(byTitle('Top').problems.join(' ')).toMatch(/picture/);
    expect(byTitle('Child').problems.join(' ')).toMatch(/level/);
    expect(r.driveMismatches.join(' ')).toMatch(/Drive has 2/);
    expect(r.ready).toBe(false);
  });
});
