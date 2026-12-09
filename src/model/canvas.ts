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
  /** Picture boxes only: how much is cropped off each side, as fractions of the picture (the picture itself is never changed). */
  crop?: Crop;
}

export interface Crop { l: number; t: number; r: number; b: number }

/** A box that holds just one picture: `![alt](path)` and nothing else. */
export function pictureOf(md: string): { alt: string; src: string } | undefined {
  const m = md.trim().match(/^!\[([^\]]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)$/);
  return m ? { alt: m[1], src: m[2] } : undefined;
}

export const pictureMd = (alt: string, src: string): string => `![${alt.replace(/[[\]]/g, '')}](${src})`;

const frac = (v: number) => (Number.isFinite(v) ? Math.min(0.95, Math.max(0, v)) : 0);
/** Keeps at least 5% of the picture visible each way. */
export function cleanCrop(c: Crop): Crop | undefined {
  let { l, t, r, b } = { l: frac(c.l), t: frac(c.t), r: frac(c.r), b: frac(c.b) };
  if (l + r > 0.95) r = 0.95 - l;
  if (t + b > 0.95) b = 0.95 - t;
  return l || t || r || b ? { l, t, r, b } : undefined;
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
    const [x, y, w, h, l, t, cr, cb] = Array.isArray(r) ? r.map(Number) : [];
    const box: Box = { x: Number.isFinite(x) ? Math.max(0, x) : 0, y: Number.isFinite(y) ? Math.max(0, y) : 0, w: Number.isFinite(w) && w >= 40 ? w : DEFAULT_W, h: Number.isFinite(h) && h > 0 ? h : 0 };
    const crop = Array.isArray(r) && r.length >= 8 ? cleanCrop({ l, t, r: cr, b: cb }) : undefined;
    if (crop) box.crop = crop;
    return box;
  });
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** `[x, y, w, h]`, plus `l, t, r, b` crop fractions for a cropped picture. */
export const boxesToHeader = (boxes: Box[]): number[][] =>
  boxes.map((b) => {
    const base = [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)];
    return b.crop ? [...base, r4(b.crop.l), r4(b.crop.t), r4(b.crop.r), r4(b.crop.b)] : base;
  });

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
