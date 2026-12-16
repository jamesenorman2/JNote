// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from './extensions';

function roundTrip(md: string): string {
  const editor = new Editor({ extensions: editorExtensions(), content: md, contentType: 'markdown' });
  const out = editor.getMarkdown();
  editor.destroy();
  return out.trim();
}

const samples: Record<string, string> = {
  headings: '# One\n\n## Two\n\n### Three',
  emphasis: 'Plain **bold** and *italic* and `code` and ~~strike~~.',
  bullets: '- one\n- two\n  - nested\n- three',
  numbered: '1. first\n2. second\n3. third',
  tasks: '- [ ] open item\n- [x] done item',
  link: 'See [the plan](https://example.com/plan) for details.',
  quote: '> quoted text\n> over two lines',
  code: '```ts\nconst a = 1;\n```',
  rule: 'above\n\n---\n\nbelow',
  // The editor pads columns to a common width; that is the canonical form.
  table: '| Name | Qty |\n| ---- | --- |\n| Bolt | 4   |\n| Nut  | 12  |',
};

describe('editor Markdown round-trip', () => {
  for (const [name, md] of Object.entries(samples)) {
    it(`keeps ${name}`, () => {
      expect(roundTrip(md)).toBe(md);
    });
  }

  it('is stable: a second pass changes nothing', () => {
    const all = Object.values(samples).join('\n\n');
    const once = roundTrip(all);
    expect(roundTrip(once)).toBe(once);
  });

  it('reads a hand-written (unpadded) table and normalises it', () => {
    expect(roundTrip('| a | b |\n| - | - |\n| 1 | 2 |')).toBe('| a   | b   |\n| --- | --- |\n| 1   | 2   |');
  });

  it('does not lose text it does not understand', () => {
    const out = roundTrip('Before\n\n<details>\n<summary>More</summary>\n\nhidden words\n</details>\n\nAfter');
    for (const w of ['Before', 'More', 'hidden words', 'After']) expect(out).toContain(w);
  });
});

describe('attachments in Markdown', () => {
  it('keeps an image that lives in _attachments', () => {
    const md = '![whiteboard](_attachments/01JE5K0000000000000000000A/whiteboard.png)';
    expect(roundTrip(md)).toBe(md);
  });
  it('keeps a link to an attached file', () => {
    const md = 'See [plan.pdf](_attachments/01JE5K0000000000000000000A/plan.pdf) for details.';
    expect(roundTrip(md)).toBe(md);
  });
  it('keeps an image with text around it', () => {
    const out = roundTrip('Before\n\n![a](_attachments/P/a.png)\n\nAfter');
    expect(out).toContain('![a](_attachments/P/a.png)');
    expect(out).toContain('Before');
    expect(out).toContain('After');
  });
});

describe('table cell line breaks', () => {
  it('does not lose the words of a cell that had a line break', () => {
    const out = roundTrip('| A | B |\n| --- | --- |\n| one<br>two | x |');
    expect(out).toContain('one');
    expect(out).toContain('two');
    expect(out).toContain('x');
  });
  it('is stable on a second pass', () => {
    const once = roundTrip('| A | B |\n| --- | --- |\n| one<br>two | x |');
    expect(roundTrip(once)).toBe(once);
  });
});
