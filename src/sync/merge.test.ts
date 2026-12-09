import { describe, expect, it } from 'vitest';
import { merge3, mergeMeta } from './merge';

const base = ['# Plan', '', 'Intro text', '', 'Budget: 10', '', 'Risks: none', ''].join('\n');

describe('merge3', () => {
  it('combines edits in different paragraphs', () => {
    const ours = base.replace('Intro text', 'Intro text, longer');
    const theirs = base.replace('Risks: none', 'Risks: weather');
    expect(merge3(base, ours, theirs)).toBe(base.replace('Intro text', 'Intro text, longer').replace('Risks: none', 'Risks: weather'));
  });
  it('combines an insertion and an edit', () => {
    const ours = base + 'Appended by us\n';
    const theirs = base.replace('Budget: 10', 'Budget: 12');
    expect(merge3(base, ours, theirs)).toBe(theirs + 'Appended by us\n');
  });
  it('gives up when both change the same line differently', () => {
    expect(merge3(base, base.replace('Budget: 10', 'Budget: 11'), base.replace('Budget: 10', 'Budget: 12'))).toBeNull();
  });
  it('accepts the same change made on both sides', () => {
    const both = base.replace('Budget: 10', 'Budget: 12');
    expect(merge3(base, both, both)).toBe(both);
  });
  it('takes the only side that changed', () => {
    const t = base.replace('Budget: 10', 'Budget: 12');
    expect(merge3(base, base, t)).toBe(t);
    expect(merge3(base, t, base)).toBe(t);
  });
  it('keeps deletions from one side with edits from the other', () => {
    const ours = base.replace('Risks: none\n', '');
    const theirs = base.replace('Intro text', 'Hello');
    expect(merge3(base, ours, theirs)).toBe(base.replace('Risks: none\n', '').replace('Intro text', 'Hello'));
  });
});

describe('mergeMeta', () => {
  const base = { id: 'x', title: 'A', tags: ['t1', 't2'], layout: 'flow' };
  it('keeps changes made on either side', () => {
    expect(mergeMeta(base, { ...base, pinned: true }, { ...base, title: 'B' })).toMatchObject({ title: 'B', pinned: true });
  });
  it('merges tags as a set, removals included', () => {
    expect(mergeMeta(base, { ...base, tags: ['t1', 't2', 'new'] }, { ...base, tags: ['t1'] })?.tags).toEqual(['t1', 'new']);
  });
  it('this device wins a clash on an ordinary field, but a layout clash is refused', () => {
    expect(mergeMeta(base, { ...base, title: 'Ours' }, { ...base, title: 'Theirs' })?.title).toBe('Ours');
    expect(mergeMeta({ ...base, canvas: [[0, 0, 1, 1]] }, { ...base, canvas: [[1, 1, 1, 1]] }, { ...base, canvas: [[2, 2, 2, 2]] })).toBeNull();
  });
  it('ignores key order', () => {
    expect(mergeMeta(base, { layout: 'flow', tags: ['t1', 't2'], title: 'A', id: 'x' }, { ...base })).toMatchObject(base);
  });
});
