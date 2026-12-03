import { describe, expect, it } from 'vitest';
import { fileNameFromTitle, parsePage, serializePage, uniqueName } from './page';
import { parseSidecar } from './sidecar';
import { ulid } from '../lib/id';

describe('parsePage / serializePage', () => {
  const text = `---
id: 01JE5K0000000000000000000A
title: Kick-off meeting
created: 2019-04-02T09:14:00Z
modified: 2026-12-03T10:22:00Z
tags: [important, follow-up]
layout: flow
---
- [ ] Send minutes

Some **text**.
`;

  it('reads front matter and body, keeping timestamps as strings', () => {
    const p = parsePage(text);
    expect(p.hadFrontMatter).toBe(true);
    expect(p.meta.id).toBe('01JE5K0000000000000000000A');
    expect(p.meta.created).toBe('2019-04-02T09:14:00Z');
    expect(p.meta.tags).toEqual(['important', 'follow-up']);
    expect(p.body).toBe('- [ ] Send minutes\n\nSome **text**.\n');
  });

  it('round-trips unchanged', () => {
    const p = parsePage(text);
    expect(serializePage(p.meta, p.body)).toBe(text);
  });

  it('preserves unknown keys that other tools add', () => {
    const p = parsePage('---\ntitle: A\nsource: web clip\nrating: 5\n---\nHi\n');
    const out = parsePage(serializePage(p.meta, p.body));
    expect(out.meta.source).toBe('web clip');
    expect(out.meta.rating).toBe(5);
  });

  it('handles a file with no front matter (e.g. written by an AI tool)', () => {
    const p = parsePage('# Just a note\n\nBody\n');
    expect(p.hadFrontMatter).toBe(false);
    expect(p.meta).toEqual({});
    expect(p.body).toBe('# Just a note\n\nBody\n');
  });

  it('never drops content when the YAML is broken', () => {
    const broken = '---\ntitle: [unclosed\n---\nImportant body\n';
    const p = parsePage(broken);
    expect(p.hadFrontMatter).toBe(false);
    expect(p.body).toBe(broken);
  });

  it('handles Windows line endings and a BOM', () => {
    const p = parsePage('﻿---\r\ntitle: Win\r\n---\r\nBody\r\n');
    expect(p.meta.title).toBe('Win');
    expect(p.body).toBe('Body\r\n');
  });

  it('accepts tags written as a plain string', () => {
    expect(parsePage('---\ntags: a, b\n---\nx').meta.tags).toEqual(['a', 'b']);
  });

  it('quotes titles that would break YAML', () => {
    const out = parsePage(serializePage({ title: 'Plan: phase #1 — "draft"' }, 'x'));
    expect(out.meta.title).toBe('Plan: phase #1 — "draft"');
  });
});

describe('file names', () => {
  it('removes characters Drive/Windows dislike', () => {
    expect(fileNameFromTitle('Q3/Q4: plan?*')).toBe('Q3 Q4 plan');
    expect(fileNameFromTitle('   ')).toBe('Untitled');
    expect(fileNameFromTitle('.hidden')).toBe('hidden');
  });
  it('makes names unique case-insensitively', () => {
    expect(uniqueName('Notes', ['notes', 'Notes (2)'])).toBe('Notes (3)');
    expect(uniqueName('Fresh', ['Notes'])).toBe('Fresh');
  });
});

describe('sidecar', () => {
  it('survives garbage', () => {
    expect(parseSidecar('not json')).toEqual({});
    expect(parseSidecar('[1,2]')).toEqual({});
  });
  it('cleans page order entries', () => {
    const s = parseSidecar('{"pages":[{"id":"a","level":1},{"nope":1},{"id":"b","level":99}]}');
    expect(s.pages).toEqual([
      { id: 'a', level: 1 },
      { id: 'b', level: 3 },
    ]);
  });
});

describe('ulid', () => {
  it('is 26 chars and sorts by time', () => {
    const a = ulid(1_000_000), b = ulid(2_000_000);
    expect(a).toHaveLength(26);
    expect(a < b).toBe(true);
  });
});
