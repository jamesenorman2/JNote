import { describe, expect, it } from 'vitest';
import { buildOutline, pagesBelow, resolveNav } from './nav';
import { indexNodes } from './tree';
import type { NodeRec } from '../store/db';

const f = (id: string, parentId: string, name: string, role?: NodeRec['role']): NodeRec => ({ id, kind: 'folder', parentId, name, role });
const p = (id: string, parentId: string, name: string): NodeRec => ({ id, kind: 'page', parentId, name, meta: { id: id.toUpperCase(), title: name }, loaded: true });

// Three top-level areas of different shapes, like Organised / Projects / Proposals.
const ix = indexNodes(
  [
    f('org', 'r', 'Organised'), p('o1', 'org', 'Loose page'),
    f('proj', 'r', 'Projects'), f('riv', 'proj', 'Riverside'), f('deep', 'riv', 'Drawings'), p('d1', 'deep', 'Rev A'),
    p('r1', 'riv', 'Site meeting'), p('r2', 'riv', 'Budget'), p('pp', 'proj', 'Project list'),
    f('prop', 'r', 'Proposals'),
    f('inbox', 'r', 'Inbox'),
  ],
  'r',
);

const names = (rows: ReturnType<typeof buildOutline>) => rows.map((r) => `${'  '.repeat(r.depth)}${r.kind === 'folder' ? (r.open ? '▾ ' : '▸ ') : ''}${r.node.name}`);

describe('outline', () => {
  it('lists every top-level folder, closed', () => {
    expect(names(buildOutline(ix, new Set()))).toEqual(['▸ Inbox', '▸ Organised', '▸ Projects', '▸ Proposals']);
  });
  it('opens any folder to any depth: sub-folders first, then pages', () => {
    expect(names(buildOutline(ix, new Set(['proj', 'riv', 'deep'])))).toEqual([
      '▸ Inbox', '▸ Organised',
      '▾ Projects', '  ▾ Riverside', '    ▾ Drawings', '      Rev A', '    Budget', '    Site meeting', '  Project list',
      '▸ Proposals',
    ]);
  });
  it('marks folders with nothing inside', () => {
    const rows = buildOutline(ix, new Set());
    expect(rows.find((r) => r.node.name === 'Proposals')?.empty).toBe(true);
    expect(rows.find((r) => r.node.name === 'Projects')?.empty).toBe(false);
  });
  it('collects every page below a folder for print and share', () => {
    expect(pagesBelow(ix, ix.byId.get('proj')!).map((r) => r.node.name)).toEqual(['Rev A', 'Budget', 'Site meeting', 'Project list']);
  });
});

describe('resolveNav', () => {
  it('opens the first real top-level folder when nothing is chosen (not the Inbox)', () => {
    const r = resolveNav(ix, { open: [] });
    expect(r.folder?.name).toBe('Organised');
    expect(r.open.has('org')).toBe(true);
    expect(r.page).toBeUndefined();
  });
  it('the folder to add to is the selected page\'s folder', () => {
    const r = resolveNav(ix, { open: ['proj', 'riv'], page: 'r2' });
    expect(r.page?.name).toBe('Budget');
    expect(r.folder?.name).toBe('Riverside');
    expect(r.pages.map((x) => x.node.name)).toEqual(['Budget', 'Site meeting']);
  });
  it('a folder clicked while a page is open becomes the place to add to, without closing the page', () => {
    const r = resolveNav(ix, { open: ['proj', 'riv'], page: 'r2', folder: 'proj' });
    expect(r.page?.name).toBe('Budget');
    expect(r.folder?.name).toBe('Projects');
    expect(r.picked?.name).toBe('Projects');
  });
  it('a selected folder with no page', () => {
    const r = resolveNav(ix, { open: ['proj'], folder: 'riv' });
    expect(r.folder?.name).toBe('Riverside');
    expect(r.page).toBeUndefined();
  });
  it('drops anything that no longer exists', () => {
    const r = resolveNav(ix, { open: ['gone', 'proj'], folder: 'gone', page: 'gone' });
    expect([...r.open]).toEqual(['proj']);
    expect(r.page).toBeUndefined();
    expect(r.folder).toBeUndefined();
  });
  it('treats a page id as a page only', () => {
    expect(resolveNav(ix, { open: [], page: 'riv' }).page).toBeUndefined();
  });
  it('copes with an empty library', () => {
    const r = resolveNav(indexNodes([], 'r'), { open: [] });
    expect(r.top).toEqual([]);
    expect(r.rows).toEqual([]);
  });
});
