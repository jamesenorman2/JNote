import { describe, expect, it } from 'vitest';
import { firstImage, hasOpenTodo, isSameDay, neighbour, shortDate, snippetOf } from './overview';

describe('overview helpers', () => {
  it('snippet drops Markdown, pictures and canvas markers', () => {
    const body = '# Site visit\n\n![plan](_attachments/x/plan.png)\n\n- [ ] Ring **Dave**\n<!-- block -->\nSee [the brief](brief.pdf).';
    expect(snippetOf(body)).toBe('Site visit Ring Dave See the brief.');
    expect(snippetOf('word '.repeat(100), 20)).toBe('word word word word…');
  });

  it('first picture skips web addresses and keeps the path', () => {
    expect(firstImage('![a](https://x.com/a.png)\n![b](_attachments/p/b.jpg "w=320")')).toBe('_attachments/p/b.jpg');
    expect(firstImage('![c](<_attachments/p/c d.png>)')).toBe('_attachments/p/c d.png');
    expect(firstImage('no pictures')).toBeUndefined();
  });

  it('open to-dos', () => {
    expect(hasOpenTodo('- [x] done\n- [ ] not yet')).toBe(true);
    expect(hasOpenTodo('- [x] done')).toBe(false);
    expect(hasOpenTodo('- [ ] ')).toBe(false);
  });

  it('dates', () => {
    const now = new Date(2026, 11, 11, 15, 0);
    expect(isSameDay(new Date(2026, 11, 11, 1).toISOString(), now)).toBe(true);
    expect(isSameDay(new Date(2026, 11, 10, 23).toISOString(), now)).toBe(false);
    expect(isSameDay(undefined, now)).toBe(false);
    expect(shortDate(new Date(2026, 11, 10, 9).toISOString(), now)).toBe('Yesterday');
    expect(shortDate('rubbish', now)).toBe('');
  });

  it('neighbour', () => {
    const l = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(neighbour(l, 'b', 1)?.id).toBe('c');
    expect(neighbour(l, 'b', -1)?.id).toBe('a');
    expect(neighbour(l, 'c', 1)).toBeUndefined();
    expect(neighbour(l, 'z', 1)).toBeUndefined();
  });
});
