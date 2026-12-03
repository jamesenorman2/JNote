import { describe, expect, it } from 'vitest';
import { indent, move, normalize, outdent } from './order';
import { indexNodes, notebooks, pagesOf, roleOf } from './tree';
import type { NodeRec } from '../store/db';

const L = (s: string) => s.split(' ').map((x) => ({ id: x[0], level: Number(x[1]) }));
const S = (l: { id: string; level: number }[]) => l.map((e) => `${e.id}${e.level}`).join(' ');

describe('page order', () => {
  it('normalizes impossible levels', () => {
    expect(S(normalize(L('a2 b3 c0 d2')))).toBe('a0 b1 c0 d1');
  });
  it('indents under the previous page, but not the first or too deep', () => {
    expect(S(indent(L('a0 b0'), 'b'))).toBe('a0 b1');
    expect(S(indent(L('a0 b0'), 'a'))).toBe('a0 b0');
    expect(S(indent(L('a0 b1 c1'), 'c'))).toBe('a0 b1 c2');
    expect(S(indent(L('a0 b1 c2'), 'c'))).toBe('a0 b1 c2'); // already at max depth
  });
  it('indents a page together with its subpages', () => {
    expect(S(indent(L('a0 b0 c1'), 'b'))).toBe('a0 b1 c2');
  });
  it('outdents with subpages', () => {
    expect(S(outdent(L('a0 b1 c2'), 'b'))).toBe('a0 b0 c1');
    expect(S(outdent(L('a0'), 'a'))).toBe('a0');
  });
  it('moves a page with its subpages past its neighbour', () => {
    expect(S(move(L('a0 b0 c1 d0'), 'b', -1))).toBe('b0 c1 a0 d0');
    expect(S(move(L('a0 b0 c1 d0'), 'a', 1))).toBe('b0 c1 a0 d0');
    expect(S(move(L('a0 b0'), 'a', -1))).toBe('a0 b0');
    expect(S(move(L('a0 b0'), 'b', 1))).toBe('a0 b0');
  });
  it('does not move a subpage out of its parent', () => {
    expect(S(move(L('a0 b1 c1'), 'b', -1))).toBe('a0 b1 c1');
    expect(S(move(L('a0 b1 c1'), 'c', 1))).toBe('a0 b1 c1');
    expect(S(move(L('a0 b1 c1'), 'c', -1))).toBe('a0 c1 b1');
  });
});

const f = (id: string, parentId: string, name: string, extra: Partial<NodeRec> = {}): NodeRec => ({ id, kind: 'folder', parentId, name, ...extra });
const p = (id: string, parentId: string, name: string, pid: string, created = '2020'): NodeRec => ({
  id, kind: 'page', parentId, name, meta: { id: pid, title: name, created }, loaded: true,
});

describe('tree', () => {
  const nodes: NodeRec[] = [
    f('nb1', 'root', 'Work'), f('nb2', 'root', 'Home'), f('x', 'root', 'Inbox'), f('j', 'root', '.jnote'),
    f('g1', 'nb1', 'Projects', { role: 'group' }), f('s1', 'g1', 'Riverside'),
    f('s2', 'nb1', 'Misc'), f('empty', 'nb2', 'Fresh'),
    p('p1', 's1', 'Beta', 'B'), p('p2', 's1', 'Alpha', 'A'), p('p3', 's1', 'Gamma', 'G', '2019'),
  ];
  const ix = indexNodes(nodes, 'root');

  it('lists notebooks (Inbox included) and hides the app folder', () => {
    expect(notebooks(ix).map((n) => n.name)).toEqual(['Home', 'Inbox', 'Work']);
  });
  it('decides roles', () => {
    expect(roleOf(ix, ix.byId.get('nb1')!)).toBe('notebook');
    expect(roleOf(ix, ix.byId.get('g1')!)).toBe('group');
    expect(roleOf(ix, ix.byId.get('s1')!)).toBe('section');
    expect(roleOf(ix, ix.byId.get('empty')!)).toBe('section'); // empty unmarked folder = section
  });
  it('orders pages by sidecar, then created date, then name', () => {
    const s1 = { ...ix.byId.get('s1')!, sidecar: { pages: [{ id: 'A', level: 0 }, { id: 'B', level: 1 }] } };
    expect(pagesOf(ix, s1).map((r) => `${r.node.name}:${r.level}`)).toEqual(['Alpha:0', 'Beta:1', 'Gamma:0']);
    expect(pagesOf(ix, ix.byId.get('s1')).map((r) => r.node.name)).toEqual(['Gamma', 'Alpha', 'Beta']);
  });
  it('hides pages pending deletion', () => {
    const gone = indexNodes(nodes.map((n) => (n.id === 'p2' ? { ...n, dirty: 'trash' as const } : n)), 'root');
    expect(pagesOf(gone, gone.byId.get('s1')).map((r) => r.node.name)).not.toContain('Alpha');
  });
});
