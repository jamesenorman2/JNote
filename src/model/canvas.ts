/**
 * Canvas pages: free-placed text boxes.
 * - The page's Markdown body holds the boxes' text in order, separated by `<!-- block -->` lines, so the page is still
 *   plain readable text for search and for AI tools.
 * - Positions live in the page header as `canvas: [[x, y, width, height], …]`, one entry per box in the same order.
 */
export const BLOCK_MARK = '<!-- block -->';
const SPLIT = /\n*[ \t]*<!--\s*block\s*-->[ \t]*\n*/;

export interface Box {
  x: number;
  y: number;
  w: number;
  /** Last known height (informational; boxes grow with their text). */
  h: number;
}

export const DEFAULT_W = 360;
const GAP = 24;

export function splitBlocks(body: string): string[] {
  const parts = body.split(SPLIT).map((s) => s.trim());
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts.length ? parts : [''];
}

export const joinBlocks = (blocks: string[]): string => blocks.map((b) => b.trim()).join(`\n\n${BLOCK_MARK}\n\n`) + '\n';

/** Read `canvas:` from a page header, ignoring anything malformed. */
export function parseBoxes(raw: unknown): Box[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => {
    const [x, y, w, h] = Array.isArray(r) ? r.map(Number) : [];
    return { x: Number.isFinite(x) ? Math.max(0, x) : 0, y: Number.isFinite(y) ? Math.max(0, y) : 0, w: Number.isFinite(w) && w >= 120 ? w : DEFAULT_W, h: Number.isFinite(h) && h > 0 ? h : 0 };
  });
}

export const boxesToHeader = (boxes: Box[]): number[][] => boxes.map((b) => [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]);

/** Exactly one box per block: extra blocks (e.g. added by an AI tool) are stacked below the others; extra boxes are dropped. */
export function reconcile(blocks: string[], boxes: Box[]): Box[] {
  const out = boxes.slice(0, blocks.length);
  for (let i = out.length; i < blocks.length; i++) {
    const bottom = out.reduce((m, b) => Math.max(m, b.y + (b.h || estimateHeight(blocks[i - 1] ?? ''))), 0);
    out.push({ x: out[0]?.x ?? GAP, y: out.length ? bottom + GAP : GAP, w: out[0]?.w ?? DEFAULT_W, h: 0 });
  }
  return out;
}

/** Rough height for placing a new box below a block whose real height is unknown. */
export const estimateHeight = (md: string): number => 60 + 24 * Math.max(1, md.split('\n').length);

/** Flow page -> canvas page: the whole text becomes one box. */
export function flowToCanvas(body: string): { blocks: string[]; boxes: Box[] } {
  return { blocks: [body.trim()], boxes: [{ x: GAP, y: GAP, w: 640, h: 0 }] };
}

/** Canvas page -> flow page: boxes read top to bottom, left to right. */
export function canvasToFlow(blocks: string[], boxes: Box[]): string {
  const bx = reconcile(blocks, boxes);
  return blocks
    .map((md, i) => ({ md: md.trim(), ...bx[i] }))
    .filter((b) => b.md)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((b) => b.md)
    .join('\n\n') + '\n';
}

/** Move the whole layout so its top-left box sits near the corner (OneNote pages carry a large left/top margin). */
export function normalise(boxes: Box[]): Box[] {
  if (!boxes.length) return boxes;
  const dx = Math.min(...boxes.map((b) => b.x)) - GAP;
  const dy = Math.min(...boxes.map((b) => b.y)) - GAP;
  return boxes.map((b) => ({ ...b, x: Math.max(0, b.x - dx), y: Math.max(0, b.y - dy) }));
}
