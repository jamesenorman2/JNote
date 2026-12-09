import { describe, expect, it } from 'vitest';
import type { BodyRec, NodeRec } from '../store/db';
import { buildDocs, normalizeTag, openTodos, plainText, SearchIndex, tagSummary } from './search';

const folder = (id: string, parentId: string, name: string, role: NodeRec['role']): NodeRec => ({ id, kind: 'folder', parentId, name, role });
const page = (id: string, parentId: string, title: string, tags: string[] = [], dirty?: NodeRec['dirty']): NodeRec => ({
  id, kind: 'page', parentId, name: title, loaded: true, dirty, meta: { id: `m-${id}`, title, tags, modified: '2026-01-01' },
});
const nodes: NodeRec[] = [
  folder('nb', 'root', 'Work', 'notebook'), folder('s1', 'nb', 'Plans', 'section'), folder('s2', 'nb', 'Notes', 'section'),
  page('p1', 's1', 'Budget review', ['finance']), page('p2', 's1', 'Roadmap', ['finance', 'q4']), page('p3', 's2', 'Meeting', []),
  page('p4', 's2', 'Gone', [], 'trash'),
];
const bodies = new Map<string, BodyRec>([
  ['p1', { id: 'p1', body: 'Compare **quarterly** spend\n- [ ] email accounts\n- [x] done thing\n', rev: 1 }],
  ['p2', { id: 'p2', body: 'Launch ![x](_attachments/m-p2/a.png) in October\n', rev: 1 }],
  ['p3', { id: 'p3', body: 'Discuss budget with Sam', rev: 1 }],
  ['p4', { id: 'p4', body: 'budget secret', rev: 1 }],
]);

describe('search', () => {
  const idx = new SearchIndex(buildDocs(nodes, bodies, 'root'));
  it('skips deleted pages', () => expect(idx.docs.map((d) => d.id).sort()).toEqual(['p1', 'p2', 'p3']));
  it('finds by body, ranks title matches first, with prefix matching', () => {
    const r = idx.search('budget');
    expect(r.map((h) => h.doc.id)).toEqual(['p1', 'p3']);
    expect(idx.search('quart')[0].doc.id).toBe('p1');
    expect(r[1].snippet).toContain('budget');
  });
  it('falls back to pages matching some of the words, and reports matched words', () => {
    expect(idx.search('budget zebra').map((h) => h.doc.id)).toEqual(['p1', 'p3']);
    expect(idx.search('octo')[0].terms).toContain('october');
  });
  it('does not index link targets', () => expect(idx.search('attachments')).toHaveLength(0));
  it('filters by notebook, section and tag', () => {
    expect(idx.search('budget', { sectionId: 's2' }).map((h) => h.doc.id)).toEqual(['p3']);
    expect(idx.search('', { tag: 'q4' }).map((h) => h.doc.id)).toEqual(['p2']);
    expect(idx.search('', { notebookId: 'nb' })).toHaveLength(3);
  });
  it('summarises tags and open to-dos', () => {
    expect(tagSummary(idx.docs).map((t) => [t.tag, t.docs.length])).toEqual([['finance', 2], ['q4', 1]]);
    expect(openTodos(nodes, bodies, 'root')).toEqual([{ id: 'p1', title: 'Budget review', where: 'Work / Plans', text: 'email accounts' }]);
  });
  it('finds text that is only inside an attachment and says which file', () => {
    const withAtt = new SearchIndex(buildDocs(nodes, bodies, 'root', [
      { id: 'm-p3/scan.pdf', pageId: 'm-p3', name: 'scan.pdf', text: 'invoice number 4471 for the boiler', method: 'pdf', at: '' },
    ]));
    const r = withAtt.search('boiler');
    expect(r.map((h) => h.doc.id)).toEqual(['p3']);
    expect(r[0].snippet).toContain('Attachment scan.pdf');
    expect(r[0].snippet).toContain('boiler');
  });
  it('normalises tags and strips markdown', () => {
    expect(normalizeTag(' #Big Idea ')).toBe('big-idea');
    expect(plainText('## Hi [a](http://x) **b**')).not.toContain('http');
    expect(plainText('One\n\n<!-- block -->\n\nTwo')).not.toContain('block');
  });
});

import { FakeDrive } from '../test/fakeDrive';
import { searchAttachmentsOnDrive } from './remote';

describe('search inside attachments via Drive', () => {
  it('maps Drive full-text hits in _attachments/<page id>/ back to their pages', async () => {
    const drive = new FakeDrive();
    const nb = drive.addFolder('root', 'Work');
    const sec = drive.addFolder(nb, 'Plans');
    const att = drive.addFolder(sec, '_attachments');
    const pdir = drive.addFolder(att, 'm-p1');
    drive.addFile(pdir, 'contract.pdf', 'termination clause 90 days');
    const stray = drive.addFolder('root', 'Elsewhere');
    drive.addFile(stray, 'other.txt', 'termination clause');
    const docs = buildDocs(nodes, bodies, 'root');
    const hits = await searchAttachmentsOnDrive(drive, 'termination clause', docs);
    expect(hits.map((h) => [h.doc.id, h.fileName])).toEqual([['p1', 'contract.pdf']]);
  });
});
