/**
 * OneNote stores each line's text as an HTML fragment, e.g.
 *   Some <span style='font-weight:bold'>bold</span> and <a href="https://x.com">a link</a>
 * This turns such a fragment into Markdown.
 */

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
}
type Fmt = Omit<Run, 'text'>;

export interface InlineStats {
  /** Formatting Markdown cannot express and that was therefore dropped. */
  dropped: Set<string>;
}

const MONO = /consolas|courier|lucida console|monospace|menlo|monaco/i;

function styleOf(el: Element, fmt: Fmt, stats: InlineStats): Fmt {
  const style = (el.getAttribute('style') ?? '').toLowerCase();
  const next = { ...fmt };
  const prop = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(style)?.[1]?.trim();
  const weight = prop('font-weight');
  if (weight) next.bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
  const fontStyle = prop('font-style');
  if (fontStyle) next.italic = fontStyle.startsWith('italic') || fontStyle.startsWith('oblique');
  const deco = prop('text-decoration') ?? prop('text-decoration-line');
  if (deco?.includes('line-through')) next.strike = true;
  if (deco?.includes('underline') && el.localName !== 'a') stats.dropped.add('underline');
  const family = prop('font-family');
  if (family && MONO.test(family)) next.code = true;
  if (prop('background') || prop('background-color') || prop('mso-highlight')) {
    const bg = prop('background') ?? prop('background-color') ?? prop('mso-highlight');
    if (bg && !/^(none|transparent|window|white|#fff(fff)?)$/.test(bg)) stats.dropped.add('highlight');
  }
  const align = prop('vertical-align');
  if (align === 'super' || align === 'sub') stats.dropped.add('superscript/subscript');
  return next;
}

function walk(node: Node, fmt: Fmt, out: Run[], stats: InlineStats): void {
  if (node.nodeType === 3) {
    const text = (node.nodeValue ?? '').replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\r\n]+/g, ' ');
    if (text) out.push({ text, ...fmt });
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = el.localName.toLowerCase();
  if (tag === 'br') {
    out.push({ text: '\n', ...fmt, bold: false, italic: false, strike: false, code: false });
    return;
  }
  let next = styleOf(el, fmt, stats);
  if (tag === 'b' || tag === 'strong') next = { ...next, bold: true };
  else if (tag === 'i' || tag === 'em') next = { ...next, italic: true };
  else if (tag === 's' || tag === 'strike' || tag === 'del') next = { ...next, strike: true };
  else if (tag === 'code' || tag === 'tt') next = { ...next, code: true };
  else if (tag === 'u') stats.dropped.add('underline');
  else if (tag === 'a') {
    const href = el.getAttribute('href');
    if (href) next = { ...next, href };
  }
  for (const child of [...el.childNodes]) walk(child, next, out, stats);
}

const sameFmt = (a: Run, b: Run) =>
  !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.strike === !!b.strike && !!a.code === !!b.code && a.href === b.href;

/** Characters that would be read as Markdown if left alone. */
export function escapeMd(s: string): string {
  return s.replace(/([\\`*_[\]<>~|])/g, '\\$1').replace(/&(?=#?\w+;)/g, '\\&');
}

/** A line must not accidentally start a heading, list or quote. */
export function escapeLineStart(line: string): string {
  return line.replace(/^(\s*)(#{1,6}(?=\s)|[-+](?=\s)|\d+(?=[.)]\s)|>)/, '$1\\$2');
}

const encodeUrl = (u: string) => u.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

/** Wrap text in a marker, keeping any leading/trailing spaces outside it (Markdown requires that). */
function wrap(text: string, marker: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return m[2] ? `${m[1]}${marker}${m[2]}${marker}${m[3]}` : text;
}

function renderRun(run: Run): string {
  const segments = run.text.split('\n');
  return segments
    .map((seg) => {
      if (!seg) return '';
      let t = run.code ? seg : escapeMd(seg);
      if (run.code) t = wrap(t.replace(/`/g, "'"), '`');
      if (run.strike) t = wrap(t, '~~');
      if (run.italic) t = wrap(t, '*');
      if (run.bold) t = wrap(t, '**');
      if (run.href) {
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
        if (m[2]) t = `${m[1]}[${m[2]}](${encodeUrl(run.href)})${m[3]}`;
      }
      return t;
    })
    .join('  \n');
}

export interface InlineResult {
  markdown: string;
  /** The same text without any formatting, for code blocks and titles. */
  plain: string;
}

export function htmlToMarkdown(html: string, stats: InlineStats, options: { noBold?: boolean } = {}): InlineResult {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const runs: Run[] = [];
  walk(doc.body, {}, runs, stats);

  const merged: Run[] = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (prev && r.text !== '\n' && prev.text !== '\n' && sameFmt(prev, r)) prev.text += r.text;
    else merged.push({ ...r });
  }
  if (options.noBold) for (const r of merged) r.bold = false;

  const markdown = merged.map(renderRun).join('').trim();
  const plain = merged.map((r) => r.text).join('').replace(/[ \t]+\n/g, '\n').trim();
  return { markdown, plain };
}
