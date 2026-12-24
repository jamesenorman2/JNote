import { describe, expect, it } from 'vitest';
import { combine, findMatches, isUntitled, paragraphs, titleFrom } from './text';

const note = (id: string, body: string, modified = '2025') => ({ id, title: id, body, modified });
const LONG = 'Heat the oil in a large pan\nAdd the onions and fry until golden\nStir in the spices and cook for a minute\nAdd the tomatoes and simmer';

describe('findMatches', () => {
  it('spots the same note twice, whatever the spacing and markers', () => {
    const m = findMatches([note('a', LONG), note('b', LONG.replace(/\n/g, '\n\n- '), '2026')], new Map());
    expect(m).toEqual([{ keep: 'b', others: ['a'], same: true }]);
  });
  it('spots a note that mostly repeats a longer one, and one wholly inside it', () => {
    const big = `${LONG}\nServe with rice and coriander`;
    expect(findMatches([note('a', big), note('b', LONG)], new Map())).toEqual([{ keep: 'a', others: ['b'], same: true }]);
    expect(findMatches([note('a', big), note('b', `${LONG}\nAdd salt`)], new Map())).toEqual([{ keep: 'a', others: ['b'], same: false }]);
  });
  it('leaves different notes, and very short ones, alone', () => {
    expect(findMatches([note('a', LONG), note('b', 'Heat the oil in a large pan\nFry the chicken for ten minutes\nRest it, then slice'), note('c', 'Ask Bob'), note('d', 'Ask Bob')], new Map())).toEqual([]);
  });
  it('never treats notes with different pictures, or pictures it could not read, as the same', () => {
    const a = `${LONG}\n![](_attachments/A/image1.png)`;
    const b = `${LONG}\n![](_attachments/B/image1.png)`;
    const at = (x: string, y: string) => new Map([['_attachments/A/image1.png', x], ['_attachments/B/image1.png', y]]);
    expect(findMatches([note('a', a), note('b', b)], at('1', '1'))[0].same).toBe(true);
    expect(findMatches([note('a', a), note('b', b)], at('1', '2'))[0]?.same).not.toBe(true);
    expect(findMatches([note('a', a), note('b', b)], new Map())[0]?.same).not.toBe(true);
  });
});

describe('combine', () => {
  it('keeps everything once', () => {
    const out = combine([{ title: 'One', body: 'Alpha\n\n| a | b |\n|---|---|\n| 1 | 2 |' }, { title: 'Two', body: 'alpha\n\nBeta\n\n| a | b |\n|---|---|\n| 1 | 3 |' }, { title: 'Three', body: 'Beta' }], new Map());
    expect(out).toBe('Alpha\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## From “Two”\n\nBeta\n\n| a | b |\n|---|---|\n| 1 | 3 |\n');
  });
  it('does not split code blocks', () => {
    expect(paragraphs('a\n\n```\nx\n\ny\n```\nb')).toEqual(['a', '```\nx\n\ny\n```\nb']);
  });
});

describe('titles', () => {
  it('names an untitled note after its first words', () => {
    expect(isUntitled('Untitled (2)')).toBe(true);
    expect(isUntitled('Untitled thoughts')).toBe(false);
    expect(titleFrom('<!-- block -->\n![x](_attachments/a/b.png)\n\n- [ ] **Call** the [plumber](http://x) about the *boiler*')).toBe('Call the plumber about the boiler');
    expect(titleFrom('12\n\n![x](_attachments/a/b.png)')).toBeUndefined();
    expect(titleFrom('word '.repeat(30))!.length).toBeLessThanOrEqual(60);
  });
});
