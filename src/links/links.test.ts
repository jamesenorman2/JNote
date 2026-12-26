import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { JNoteDB } from '../store/db';
import { LinkMatcher, pageName, parseIndex, shortName, standardsIn, type HandbookIndex } from './match';
import { pageAddress, pageIdIn, parseGoto } from './address';
import { relatedNotes } from './related';
import { refreshHandbook, savedHandbook } from './handbook';
import { SearchIndex, type SearchDoc } from '../search/search';

const page = (t: string, over: Partial<HandbookIndex['pages'][0]> = {}) => ({ t, u: `https://book.example/${t.replace(/\W+/g, '-')}/`, s: ['physical'], w: '', d: [], ...over });
const index: HandbookIndex = {
  kind: 'handbook-links', v: 1, built: '', home: 'https://book.example',
  pages: [
    page('Blast-resistant glazing', { s: ['blast', 'physical'], w: 'laminated glass; window frame; glazing hazard', d: [{ t: 'Glazing folder', u: 'https://d.example/f', f: 1 }, { t: 'Flying glass advice', u: 'https://d.example/1' }] }),
    page('Rising bollards and road blockers', { s: ['hvm'], w: 'bollard; vsb; safety loop' }),
    page('LPS 1175', { n: 'Physical security of building components', w: 'forced entry', d: [{ t: 'LPS 1175 Requirements', u: 'https://d.example/2', n: 'Issue 7' }] }),
    page('BS EN 1627', { n: 'Burglar resistance of doors and windows', w: 'forced entry' }),
    page('Running a security control room', { s: ['electronic'], w: 'control room; shift handover' }),
    page('Door contacts', { s: ['electronic'], w: 'contact; door' }),
    ...Array.from({ length: 30 }, (_, i) => page(`Filler topic${i} alpha${i}`)),
  ],
};
const m = new LinkMatcher(index);
const titles = (title: string, body = '', tags: string[] = []) => m.links({ title, body, tags }).pages.map((p) => p.t);

describe('matching a note to the handbook', () => {
  it('finds the page, puts real files before folders, and offers the right calculator', () => {
    const l = m.links({ title: 'Blast glazing', body: 'Laminated glass in the window frame' });
    expect(l.pages[0].t).toBe('Blast-resistant glazing');
    expect(l.docs.map((d) => d.u)).toEqual(['https://d.example/1', 'https://d.example/f']);
    expect(l.tools.map((t) => t.id)).toEqual(['blast']);
    expect(titles('Bollard spacing', 'Clear gap')).toEqual(['Rising bollards and road blockers']);
    expect(m.links({ title: 'Bollards', body: '' }).tools.map((t) => t.id)).toEqual(['vda']);
  });
  it('knows a standard by its number, however it is written', () => {
    expect(standardsIn('see LPS1175, BS EN 1627 and EN 1627-2')).toEqual(new Set(['lps1175', '1627', '1627-2']));
    expect(titles('Meeting', 'We agreed EN 1627 RC3 doors')).toEqual(['BS EN 1627']);
    expect(titles('Phone', 'Call 1627 about the order')).toEqual([]);
  });
  it('a note that links to a page is linked to it', () => {
    expect(titles('Thoughts', 'https://book.example/Running-a-security-control-room/')).toEqual(['Running a security control room']);
  });
  it('stays silent on notes that are not about security', () => {
    for (const [t, b] of [['Contacts', 'Plumber and electrician numbers'], ['Chicken curry', 'Fry the onions'], ['House ideas', 'New kitchen window, front door colour, glass shower'], ['Running', 'Ran 5k, then room to stretch'], ['', '']]) expect(titles(t, b), t).toEqual([]);
  });
  it('refuses a file that is not the expected list, and drops links that are not https', () => {
    expect(parseIndex('nope')).toBeUndefined();
    expect(parseIndex('{"kind":"other"}')).toBeUndefined();
    const x = parseIndex(JSON.stringify({ ...index, pages: [page('A', { u: 'javascript:alert(1)' }), page('B', { d: [{ t: 'x', u: 'http://a' }, { t: 'y', u: 'https://a' }] })] }))!;
    expect(x.pages.map((p) => [p.t, p.d.length])).toEqual([['B', 1]]);
  });
});

it('names are short enough to read at a glance', () => {
  expect(shortName('OneNote export on-2026-002: Counter section, Glass pages (anonymised)')).toBe('Counter section, Glass pages');
  expect(shortName('PAS 1 Guide to things (2021). Pages 1 to 9 read')).toBe('PAS 1 Guide to things');
  expect(shortName('word '.repeat(40)).length).toBeLessThanOrEqual(91);
  expect(pageName(page('ISO 1', { n: 'ISO 1 — Things' }))).toBe('ISO 1 — Things');
  expect(pageName(page('ISO 1', { n: 'Things' }))).toBe('ISO 1: Things');
});

describe('addresses that open the app somewhere', () => {
  it('reads a page or a search', () => {
    expect(parseGoto('/', '?p=abc-1')).toEqual({ page: 'abc-1' });
    expect(parseGoto('/', '?q=blast%20glass')).toEqual({ search: 'blast glass' });
    expect(parseGoto('/', '?signin=ok')).toBeNull();
    expect(parseGoto('/capture', '?q=x')).toBeNull();
  });
  it('a link to a note opens in the app; any other link does not', () => {
    const o = 'https://noted.example';
    expect(pageIdIn(pageAddress(o, 'a b'), o)).toBe('a b');
    expect(pageIdIn('https://elsewhere.example/?p=1', o)).toBeUndefined();
    expect(pageIdIn('_attachments/x/y.pdf', o)).toBeUndefined();
  });
});

it('related notes share the subject in their title or tags, not a stray word', () => {
  const doc = (id: string, title: string, body = '', tags: string[] = []): SearchDoc => ({ id, title, body, tags, attachments: [], where: 'Work', notebookId: 'n', sectionId: 's', folderIds: ['n'] });
  const docs = [doc('1', 'Bollard spacing'), doc('2', 'Bollard foundations and spacing'), doc('3', 'Shopping', 'bollard spacing'), doc('4', 'Gaps', '', ['bollard-spacing'])];
  const ix = new SearchIndex();
  docs.forEach((d) => ix.upsert(d));
  expect(relatedNotes(docs[0], (q) => ix.search(q)).map((d) => d.id).sort()).toEqual(['2', '4']);
});

it('the list comes from the newest file beside the notes, is kept for offline, and is checked twice a day', async () => {
  const drive = new FakeDrive();
  const root = drive.addFolder('root', 'JNote');
  const folder = drive.addFolder('root', 'Security-Handbook');
  drive.addFile(folder, 'handbook-links-2026-12-01.json', JSON.stringify({ ...index, built: 'old' }));
  drive.addFile(folder, 'handbook-links-2026-12-26.json', JSON.stringify({ ...index, built: 'new' }));
  drive.addFile(folder, 'notes.json', '{}');
  const db = new JNoteDB(`links-${Math.random()}`);
  expect((await refreshHandbook(db, drive, root, 1e12))?.built).toBe('new');
  expect((await savedHandbook(db))?.built).toBe('new');
  drive.calls = [];
  expect(await refreshHandbook(db, drive, root, 1e12 + 3600_000)).toBeUndefined();
  expect(drive.calls).toEqual([]);
  drive.addFile(folder, 'handbook-links-2027-01-02.json', JSON.stringify({ ...index, built: 'newer' }));
  expect((await refreshHandbook(db, drive, root, 1e12 + 13 * 3600_000))?.built).toBe('newer');
});
