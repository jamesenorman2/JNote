import { attachmentPath, safeFileName, uniqueFileName } from '../../model/attachments';
import { escapeLineStart, htmlToMarkdown, type InlineStats } from './inline';
import { attr, isTrue, kid, kids, num, parseXml } from './xml';

/** Finds the bytes of an image or file that a page refers to. Returns undefined if it was not exported. */
export type BinaryResolver = (ref: {
  kind: 'image' | 'file';
  callbackId?: string;
  objectId?: string;
  inlineBase64?: string;
  pathCache?: string;
  preferredName?: string;
}) => Promise<Blob | undefined>;

export interface ConvertedAttachment {
  name: string;
  blob: Blob;
}

export interface CanvasBlock {
  x: number;
  y: number;
  width?: number;
  height?: number;
  markdown: string;
}

export interface ConvertedPage {
  title: string;
  created?: string;
  modified?: string;
  /** Names of non-to-do OneNote tags used on the page (e.g. "Important"). */
  tags: string[];
  layout: 'flow' | 'canvas';
  body: string;
  attachments: ConvertedAttachment[];
  canvas?: CanvasBlock[];
  warnings: string[];
  counts: { images: number; files: number; ink: number; tables: number; tasks: number; internalLinks: number };
}

interface Ctx {
  pageId: string;
  styles: Map<string, string>;
  tagDefs: Map<string, { name: string; symbol: string; type: string }>;
  resolver: BinaryResolver;
  taken: Set<string>;
  attachments: ConvertedAttachment[];
  warnings: string[];
  stats: InlineStats;
  tags: Set<string>;
  counts: ConvertedPage['counts'];
  imageNo: number;
  fileNo: number;
}

const FORMAT_EXT: Record<string, string> = { jpeg: 'jpg', jpg: 'jpg', png: 'png', gif: 'gif', bmp: 'bmp', tiff: 'tif', emf: 'emf', wmf: 'wmf', svg: 'svg', webp: 'webp' };
const BROWSER_IMAGE = new Set(['jpg', 'png', 'gif', 'bmp', 'svg', 'webp']);
const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };

const pad = (n: number) => String(n);
const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

function textOf(t: Element | undefined, ctx: Ctx, noBold = false) {
  return htmlToMarkdown(t?.textContent ?? '', ctx.stats, { noBold });
}

/** Add a binary to the page's attachments and return its file name (or undefined if the bytes are missing). */
async function addBinary(ctx: Ctx, kind: 'image' | 'file', el: Element, wanted: string): Promise<string | undefined> {
  const callbackId = attr(kid(el, 'CallbackID'), 'callbackID');
  const data = kid(el, 'Data')?.textContent?.trim();
  const blob = await ctx.resolver({
    kind,
    callbackId,
    objectId: attr(el, 'objectID'),
    inlineBase64: data || undefined,
    pathCache: attr(el, 'pathCache'),
    preferredName: attr(el, 'preferredName'),
  });
  if (!blob) return undefined;
  const name = uniqueFileName(safeFileName(wanted, kind === 'image' ? 'image' : 'file'), ctx.taken);
  ctx.taken.add(name);
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  ctx.attachments.push({ name, blob: blob.type || !MIME_BY_EXT[ext] ? blob : new Blob([blob], { type: MIME_BY_EXT[ext] }) });
  return name;
}

async function renderImage(el: Element, ctx: Ctx): Promise<string> {
  ctx.counts.images++;
  const format = (attr(el, 'format') ?? 'png').toLowerCase();
  const ext = FORMAT_EXT[format] ?? format;
  const n = ++ctx.imageNo;
  const name = await addBinary(ctx, 'image', el, `image-${pad(n)}.${ext}`);
  if (!name) {
    ctx.warnings.push(`Image ${n} was not in the export, so it is missing from this page.`);
    return '*[image missing from export]*';
  }
  if (!BROWSER_IMAGE.has(ext)) {
    ctx.warnings.push(`Image ${n} is in ${ext.toUpperCase()} format, which browsers cannot show. It is attached as a file.`);
    return `[${name}](${attachmentPath(ctx.pageId, name)})`;
  }
  const alt = (attr(el, 'alt') ?? '').replace(/[[\]\n]/g, ' ').trim();
  return `![${alt}](${attachmentPath(ctx.pageId, name)})`;
}

async function renderFile(el: Element, ctx: Ctx): Promise<string> {
  ctx.counts.files++;
  const n = ++ctx.fileNo;
  const preferred = attr(el, 'preferredName') || attr(el, 'fileName') || `file-${n}`;
  const name = await addBinary(ctx, 'file', el, preferred);
  if (!name) {
    ctx.warnings.push(`Attachment "${preferred}" was not in the export, so it is missing from this page.`);
    return `*[attachment missing from export: ${preferred.replace(/[[\]]/g, ' ')}]*`;
  }
  return `[${preferred.replace(/[[\]]/g, ' ')}](${attachmentPath(ctx.pageId, name)})`;
}

/** One table cell on a single line (Markdown tables cannot hold paragraphs). */
async function renderCell(cell: Element, ctx: Ctx): Promise<string> {
  const kidsOf = kid(cell, 'OEChildren');
  if (!kidsOf) return '';
  const pieces: string[] = [];
  const walkOEs = async (parent: Element, bullet: boolean) => {
    for (const oe of kids(parent, 'OE')) {
      const bits: string[] = [];
      for (const c of [...oe.children]) {
        if (c.localName === 'T') bits.push(textOf(c, ctx).markdown.replace(/\s*\n\s*/g, ' '));
        else if (c.localName === 'Image') bits.push(await renderImage(c, ctx));
        else if (c.localName === 'InsertedFile' || c.localName === 'MediaFile') bits.push(await renderFile(c, ctx));
        else if (c.localName === 'Table') {
          ctx.warnings.push('A table inside a table cell was flattened to text.');
          bits.push(await flattenTable(c, ctx));
        }
      }
      const line = bits.filter(Boolean).join(' ');
      const isList = !!kid(oe, 'List');
      if (line) pieces.push(isList || bullet ? `• ${line}` : line);
      const nested = kid(oe, 'OEChildren');
      if (nested) await walkOEs(nested, true);
    }
  };
  await walkOEs(kidsOf, false);
  return pieces.join('<br>');
}

async function flattenTable(table: Element, ctx: Ctx): Promise<string> {
  const cells: string[] = [];
  for (const row of kids(table, 'Row')) for (const cell of kids(row, 'Cell')) cells.push(await renderCell(cell, ctx));
  return cells.filter(Boolean).join(' · ').replace(/<br>/g, ' ');
}

async function renderTable(table: Element, ctx: Ctx): Promise<string[]> {
  ctx.counts.tables++;
  const rows: string[][] = [];
  for (const row of kids(table, 'Row')) {
    const cells: string[] = [];
    for (const cell of kids(row, 'Cell')) cells.push(await renderCell(cell, ctx));
    rows.push(cells);
  }
  const cols = Math.max(num(kid(table, 'Columns'), 'index') ?? 0, kids(kid(table, 'Columns') ?? table, 'Column').length, ...rows.map((r) => r.length), 1);
  if (rows.length === 0) return [];
  const norm = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
  // Markdown tables need a header row. OneNote's first row becomes the header.
  const line = (cells: string[]) => `| ${cells.map((c) => c || ' ').join(' | ')} |`;
  return [line(norm[0]), `| ${Array(cols).fill('---').join(' | ')} |`, ...norm.slice(1).map(line)];
}

type Kind = 'list' | 'para' | 'code' | 'table' | 'quote' | 'heading';

const INDENT = '    ';
const isTodo = (def?: { name: string; symbol: string }) => !!def && (def.symbol === '3' || /to ?do/i.test(def.name));

async function renderOEs(parent: Element, ctx: Ctx, level: number, inListContext: boolean): Promise<string[]> {
  const out: string[] = [];
  let prev: Kind | null = null;
  let codeBuf: string[] = [];

  const push = (kind: Kind, lines: string[]) => {
    if (prev && !(prev === 'list' && kind === 'list') && out[out.length - 1] !== '') out.push('');
    out.push(...lines);
    prev = kind;
  };
  const flushCode = () => {
    if (!codeBuf.length) return;
    push('code', ['```', ...codeBuf, '```']);
    codeBuf = [];
  };

  for (const oe of kids(parent, 'OE')) {
    const styleName = ctx.styles.get(attr(oe, 'quickStyleIndex') ?? '') ?? '';
    const list = kid(oe, 'List');
    const tags = kids(oe, 'Tag').map((t) => ({ el: t, def: ctx.tagDefs.get(attr(t, 'index') ?? '') }));
    const todo = tags.find((t) => isTodo(t.def));
    const otherTags = tags.filter((t) => t !== todo && t.def);

    const bits: string[] = [];
    let plain = '';
    const tableBlocks: string[][] = [];
    for (const c of [...oe.children]) {
      switch (c.localName) {
        case 'T': {
          const heading = /^h([1-6])$/i.exec(styleName);
          const r = textOf(c, ctx, !!heading);
          if (r.markdown) bits.push(r.markdown);
          plain += (plain && r.plain ? ' ' : '') + r.plain;
          break;
        }
        case 'Image':
          bits.push(await renderImage(c, ctx));
          break;
        case 'InsertedFile':
        case 'MediaFile':
          bits.push(await renderFile(c, ctx));
          break;
        case 'Table':
          tableBlocks.push(await renderTable(c, ctx));
          break;
        case 'InkDrawing':
        case 'InkParagraph':
        case 'InkWord':
        case 'InkWordGroup':
          ctx.counts.ink++;
          break;
      }
    }

    for (const t of otherTags) {
      const name = t.def!.name;
      ctx.tags.add(name);
      bits.unshift(`**⚑ ${name.replace(/[*_[\]]/g, '')}**`);
    }
    let text = bits.join(' ').trim();
    const children = kid(oe, 'OEChildren');

    if (!text && !children && !tableBlocks.length) continue; // empty line

    // Code style: gather consecutive lines into one fenced block.
    if (/^code$/i.test(styleName) && !list && !todo && plain) {
      codeBuf.push(plain);
      continue;
    }
    flushCode();

    const heading = /^h([1-6])$/i.exec(styleName);
    const indent = INDENT.repeat(level);
    if (text) {
      if (todo || list) {
        const done = todo ? isTrue(todo.el, 'completed') : false;
        if (todo) ctx.counts.tasks++;
        const marker = todo ? (done ? '- [x] ' : '- [ ] ') : kid(list!, 'Number') ? '1. ' : '- ';
        push('list', [`${indent}${marker}${text}`]);
      } else if (heading) {
        push('heading', [`${'#'.repeat(Number(heading[1]))} ${text}`]);
      } else if (/^cite$/i.test(styleName)) {
        push('quote', [`> ${text}`]);
      } else {
        text = escapeLineStart(text);
        // Nested content of a plain paragraph is shown as a list under it.
        push(inListContext ? 'list' : 'para', [inListContext ? `${indent}- ${text}` : text]);
      }
    }
    if (children) {
      const asList = !!(todo || list) || (!!text && !heading);
      const nested = await renderOEs(children, ctx, asList && (todo || list) ? level + 1 : level, true);
      if (nested.length) {
        if (!text) push('para', nested);
        else {
          out.push(...nested.map((l) => l));
          prev = 'list';
        }
      }
    }
    for (const lines of tableBlocks) {
      if (lines.length) {
        if (todo || list) ctx.warnings.push('A table inside a list item was moved below the list.');
        push('table', lines);
      }
    }
  }
  flushCode();
  return out;
}

interface Block {
  x: number;
  y: number;
  width?: number;
  height?: number;
  markdown: string;
}

export interface ConvertOptions {
  /** The page's permanent id in JNote; used in attachment paths. */
  pageId: string;
  resolver: BinaryResolver;
  /** Name from the notebook hierarchy, used if the page has no title element. */
  fallbackTitle?: string;
}

/** Convert one OneNote page (GetPageContent XML) to Markdown. */
export async function convertPage(xml: string, opts: ConvertOptions): Promise<ConvertedPage> {
  const root = parseXml(xml).documentElement;
  const ctx: Ctx = {
    pageId: opts.pageId,
    styles: new Map(),
    tagDefs: new Map(),
    resolver: opts.resolver,
    taken: new Set(),
    attachments: [],
    warnings: [],
    stats: { dropped: new Set() },
    tags: new Set(),
    counts: { images: 0, files: 0, ink: 0, tables: 0, tasks: 0, internalLinks: 0 },
    imageNo: 0,
    fileNo: 0,
  };
  for (const d of kids(root, 'QuickStyleDef')) ctx.styles.set(attr(d, 'index') ?? '', attr(d, 'name') ?? '');
  for (const d of kids(root, 'TagDef')) ctx.tagDefs.set(attr(d, 'index') ?? '', { name: attr(d, 'name') ?? 'Tag', symbol: attr(d, 'symbol') ?? '', type: attr(d, 'type') ?? '' });

  const titleEl = kid(kid(root, 'Title') ?? root, 'OE');
  const title = (titleEl ? htmlToMarkdown(kid(titleEl, 'T')?.textContent ?? '', ctx.stats).plain : '') || attr(root, 'name') || opts.fallbackTitle || 'Untitled page';

  const blocks: Block[] = [];
  const position = (el: Element, index: number) => {
    const pos = kid(el, 'Position');
    const size = kid(el, 'Size');
    return { x: num(pos, 'x') ?? 0, y: num(pos, 'y') ?? index * 1000, width: num(size, 'width'), height: num(size, 'height') };
  };

  let index = 0;
  for (const el of [...root.children]) {
    const geo = () => position(el, index++);
    if (el.localName === 'Outline') {
      const g = geo();
      const children = kid(el, 'OEChildren');
      const lines = children ? await renderOEs(children, ctx, 0, false) : [];
      if (lines.length) blocks.push({ ...g, markdown: lines.join('\n') });
    } else if (el.localName === 'Image') {
      blocks.push({ ...geo(), markdown: await renderImage(el, ctx) });
    } else if (el.localName === 'InsertedFile' || el.localName === 'MediaFile') {
      blocks.push({ ...geo(), markdown: await renderFile(el, ctx) });
    } else if (el.localName === 'InkDrawing') {
      ctx.counts.ink++;
    }
  }

  blocks.sort((a, b) => a.y - b.y || a.x - b.x);
  // Side-by-side or scattered blocks mean the page was laid out freely, not as a single column.
  const x0 = blocks[0]?.x ?? 0;
  const layout: 'flow' | 'canvas' = blocks.length > 1 && blocks.some((b) => Math.abs(b.x - x0) > 40) ? 'canvas' : 'flow';

  const body = blocks.map((b) => b.markdown).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  const internal = (body.match(/\]\(onenote:/g) ?? []).length;
  ctx.counts.internalLinks = internal;
  if (ctx.counts.ink) ctx.warnings.push(`${ctx.counts.ink} handwriting/drawing item(s) were not converted (ink is not supported yet).`);
  if (ctx.stats.dropped.size) ctx.warnings.push(`Some formatting was dropped: ${[...ctx.stats.dropped].join(', ')}.`);
  if (internal) ctx.warnings.push(`${internal} link(s) to other OneNote pages were kept as-is and still point into OneNote.`);
  if (layout === 'canvas') ctx.warnings.push('Free-form layout: imported as a canvas page (text boxes keep their positions; pictures and tables inside boxes are kept).');

  return {
    title,
    created: attr(root, 'dateTime'),
    modified: attr(root, 'lastModifiedTime'),
    tags: [...ctx.tags].map(slug).filter(Boolean),
    layout,
    body: body ? body + '\n' : '',
    attachments: ctx.attachments,
    canvas: layout === 'canvas' ? blocks.map((b) => ({ x: b.x, y: b.y, width: b.width, height: b.height, markdown: b.markdown })) : undefined,
    warnings: ctx.warnings,
    counts: ctx.counts,
  };
}
