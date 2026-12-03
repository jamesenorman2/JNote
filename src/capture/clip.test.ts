import { describe, expect, it } from 'vitest';
import { bookmarklet, clipToPage, parseCapture } from './clip';

describe('parseCapture', () => {
  it('ignores other paths', () => expect(parseCapture('/', '?url=x')).toBeNull());
  it('reads the three fields', () => {
    expect(parseCapture('/capture', '?title=Hello&url=https%3A%2F%2Fa.io%2Fx&text=Some+words')).toEqual({ title: 'Hello', url: 'https://a.io/x', text: 'Some words' });
  });
  it('finds a link inside shared text (Android)', () => {
    const c = parseCapture('/capture/', '?text=' + encodeURIComponent('Great read https://example.com/post?a=1'));
    expect(c).toEqual({ title: undefined, url: 'https://example.com/post?a=1', text: 'Great read' });
  });
});

describe('clipToPage', () => {
  it('links, quotes the selection and tags it', () => {
    const p = clipToPage({ title: 'A [post]', url: 'https://www.example.com/a(1)', text: 'line one\nline two' }, new Date('2026-12-03T10:00:00Z'));
    expect(p.title).toBe('A [post]');
    expect(p.body).toBe('[A  post ](https://www.example.com/a(1%29)\n\n> line one\n> line two\n\n*Clipped 2026-12-03 from example.com*\n');
    expect(p.tags).toEqual(['clip']);
    expect(p.extra).toEqual({ source: 'https://www.example.com/a(1)' });
  });
  it('falls back to the host, the text, then a default title', () => {
    expect(clipToPage({ url: 'https://news.site/x' }).title).toBe('news.site');
    expect(clipToPage({ text: 'Remember the milk\nand eggs' }).title).toBe('Remember the milk');
    expect(clipToPage({}).title).toBe('Web clip');
  });
});

describe('bookmarklet', () => {
  it('is a javascript: link that opens the capture route of this site', () => {
    const b = decodeURIComponent(bookmarklet('https://jnote-omega.vercel.app'));
    expect(b.startsWith('javascript:')).toBe(true);
    expect(b).toContain('https://jnote-omega.vercel.app');
    expect(b).toContain('/capture?url=');
    expect(() => new Function(b.slice('javascript:'.length))).not.toThrow();
  });
});
