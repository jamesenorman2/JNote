import { describe, expect, it } from 'vitest';
import { parsePage, serializePage } from './page';
import { BLOCK_MARK, boxesToHeader, canvasToFlow, flowToCanvas, joinBlocks, normalise, parseBoxes, reconcile, splitBlocks } from './canvas';

describe('blocks', () => {
  it('round-trips through the Markdown body', () => {
    const blocks = ['# Title\n\ntext', '- a\n- b', 'last'];
    const body = joinBlocks(blocks);
    expect(body).toContain(BLOCK_MARK);
    expect(splitBlocks(body)).toEqual(blocks);
  });
  it('tolerates hand-edited separators and always returns at least one block', () => {
    expect(splitBlocks('a\n<!--block-->\nb\n\n\n<!--  block  -->\n\nc')).toEqual(['a', 'b', 'c']);
    expect(splitBlocks('')).toEqual(['']);
    expect(splitBlocks('only\n\n<!-- block -->\n')).toEqual(['only']);
  });
});

describe('boxes', () => {
  it('reads the header defensively', () => {
    expect(parseBoxes('nope')).toEqual([]);
    expect(parseBoxes([[10, 20, 300, 80], [-5, 'x', 5], 'bad'])).toEqual([
      { x: 10, y: 20, w: 300, h: 80 },
      { x: 0, y: 0, w: 360, h: 0 },
      { x: 0, y: 0, w: 360, h: 0 },
    ]);
  });
  it('stacks boxes for blocks that have none, and drops extra boxes', () => {
    const r = reconcile(['a', 'b', 'c'], [{ x: 40, y: 30, w: 300, h: 100 }]);
    expect(r).toHaveLength(3);
    expect(r[1].x).toBe(40);
    expect(r[1].y).toBeGreaterThanOrEqual(30 + 100);
    expect(r[2].y).toBeGreaterThan(r[1].y);
    expect(reconcile(['a'], [{ x: 0, y: 0, w: 300, h: 0 }, { x: 5, y: 5, w: 300, h: 0 }])).toHaveLength(1);
  });
  it('normalises the margin away', () => {
    expect(normalise([{ x: 36, y: 86, w: 300, h: 10 }, { x: 400, y: 90, w: 200, h: 10 }]).map((b) => [b.x, b.y])).toEqual([[24, 24], [388, 28]]);
  });
});

describe('layout conversion', () => {
  it('flow -> canvas -> flow keeps the text', () => {
    const c = flowToCanvas('Hello\n\nworld\n');
    expect(c.blocks).toEqual(['Hello\n\nworld']);
    expect(canvasToFlow(c.blocks, c.boxes)).toBe('Hello\n\nworld\n');
  });
  it('canvas -> flow reads top to bottom, then left to right', () => {
    const boxes = [{ x: 400, y: 20, w: 200, h: 0 }, { x: 20, y: 200, w: 200, h: 0 }, { x: 20, y: 20, w: 200, h: 0 }];
    expect(canvasToFlow(['right', 'below', 'left'], boxes)).toBe('left\n\nright\n\nbelow\n');
  });
});

describe('in the page file', () => {
  it('stores positions in the header and the text in the body, and reads them back', () => {
    const blocks = ['one', 'two'];
    const boxes = [{ x: 24, y: 24, w: 300, h: 80 }, { x: 400, y: 24, w: 250, h: 0 }];
    const file = serializePage({ id: 'P', title: 'T', layout: 'canvas', canvas: boxesToHeader(boxes) }, joinBlocks(blocks));
    expect(file).toContain('canvas: [[24, 24, 300, 80], [400, 24, 250, 0]]');
    const p = parsePage(file);
    expect(p.meta.layout).toBe('canvas');
    expect(parseBoxes(p.meta.canvas)).toEqual(boxes);
    expect(splitBlocks(p.body)).toEqual(blocks);
  });
});

describe('picture boxes', () => {
  it('recognises a box holding only a picture', async () => {
    const { pictureOf } = await import('./canvas');
    expect(pictureOf('![photo.png](_attachments/m1/photo.png)')).toEqual({ alt: 'photo.png', src: '_attachments/m1/photo.png' });
    expect(pictureOf('text ![a](b.png)')).toBeUndefined();
  });
  it('keeps crop through the page header, and drops nonsense', async () => {
    const { parseBoxes, boxesToHeader } = await import('./canvas');
    const boxes = parseBoxes([[10, 20, 300, 0, 0.1, 0.2, 0.05, 0], [0, 0, 200, 0], [0, 0, 200, 0, 0, 0, 0, 0]]);
    expect(boxes[0].crop).toEqual({ l: 0.1, t: 0.2, r: 0.05, b: 0 });
    expect(boxes[1].crop).toBeUndefined();
    expect(boxes[2].crop).toBeUndefined();
    expect(boxesToHeader(boxes)).toEqual([[10, 20, 300, 0, 0.1, 0.2, 0.05, 0], [0, 0, 200, 0], [0, 0, 200, 0]]);
    expect(parseBoxes([[0, 0, 200, 0, 0.9, 0, 0.9, 0]])[0].crop!.r).toBeCloseTo(0.05);
  });
});
