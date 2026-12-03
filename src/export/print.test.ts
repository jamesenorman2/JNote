// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { markdownToHtml, pagesToHtml, resolveImages } from './print';

describe('print', () => {
  it('renders markdown with tables, tasks and headings', () => {
    const html = markdownToHtml('## Plan\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n');
    expect(html).toContain('<h2>Plan</h2>');
    expect(html).toContain('<table');
    expect(html).toContain('type="checkbox"');
  });

  it('puts each page in its own article with title, tags and escaped text', () => {
    const html = pagesToHtml([
      { title: 'A & B', tags: ['x'], body: 'one\n', sectionId: 's', level: 0 },
      { title: 'Sub', tags: [], body: 'two\n', sectionId: 's', level: 1 },
    ]);
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain('A &amp; B');
    expect(html).toContain('#x');
    expect(html).toContain('lvl1');
  });

  it('swaps attachment image paths for object URLs, and says so when an image is unavailable', async () => {
    const host = document.createElement('div');
    host.innerHTML = pagesToHtml([
      { title: 'P', tags: [], body: '![ok](_attachments/PID/a.png) ![gone](_attachments/PID/b.png)\n', sectionId: 'sec', level: 0 },
    ]);
    URL.createObjectURL = () => 'blob:fake';
    URL.revokeObjectURL = () => {};
    const asked: string[] = [];
    await resolveImages(host, async (p, s) => { asked.push(`${s}:${p}`); return p.endsWith('a.png') ? new Blob(['x']) : undefined; });
    expect(asked).toEqual(['sec:_attachments/PID/a.png', 'sec:_attachments/PID/b.png']);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:fake');
    expect(host.textContent).toContain('image not available');
  });
});
