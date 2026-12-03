import { describe, expect, it } from 'vitest';
import { resolveNav } from './nav';
import { indexNodes } from './tree';
import type { NodeRec } from '../store/db';

const f = (id: string, parentId: string, name: string, role?: NodeRec['role']): NodeRec => ({ id, kind: 'folder', parentId, name, role });
const p = (id: string, parentId: string, name: string): NodeRec => ({ id, kind: 'page', parentId, name, meta: { id: id.toUpperCase(), title: name }, loaded: true });

const ix = indexNodes(
  [
    f('nb', 'r', 'Work'), f('g', 'nb', 'Projects', 'group'), f('s1', 'g', 'Riverside'), f('s2', 'nb', 'Admin'),
    p('a', 's2', 'A'), p('b', 's2', 'B'), p('c', 'nb', 'Loose'), p('d', 's1', 'D'),
  ],
  'r',
);

describe('resolveNav', () => {
  it('defaults to the first notebook, first section and first page', () => {
    const r = resolveNav(ix, { trail: [] });
    expect(r.notebook?.name).toBe('Work');
    expect(r.section?.name).toBe('Admin');
    expect(r.page?.name).toBe('A');
  });
  it('shows groups, sections and a tab for pages sitting directly in the notebook', () => {
    const r = resolveNav(ix, { trail: [] });
    expect(r.tabs.map((t) => `${t.node.name}:${t.role}${t.loose ? ':loose' : ''}`)).toEqual(['Admin:section', 'Projects:group', 'Work:section:loose']);
  });
  it('enters a group', () => {
    const r = resolveNav(ix, { nb: 'nb', trail: ['g'] });
    expect(r.trail.map((n) => n.name)).toEqual(['Projects']);
    expect(r.section?.name).toBe('Riverside');
    expect(r.page?.name).toBe('D');
  });
  it('falls back sensibly when the saved selection no longer exists', () => {
    const r = resolveNav(ix, { nb: 'gone', trail: ['gone'], sec: 'gone', page: 'gone' });
    expect(r.notebook?.name).toBe('Work');
    expect(r.trail).toEqual([]);
    expect(r.page?.name).toBe('A');
  });
  it('keeps a valid selection', () => {
    const r = resolveNav(ix, { nb: 'nb', trail: [], sec: 's2', page: 'b' });
    expect(r.page?.name).toBe('B');
  });
  it('copes with no notebooks at all', () => {
    const r = resolveNav(indexNodes([], 'r'), { trail: [] });
    expect(r.notebook).toBeUndefined();
    expect(r.tabs).toEqual([]);
  });
});
