import { ATTACHMENTS_DIR, attachmentRefs, parseAttachmentPath } from '../model/attachments';

/** Comparing and combining the text of notes. Pure functions: pictures are told apart by a fingerprint of the file, passed in. */
export type Prints = Map<string, string>; // attachment path -> fingerprint of the file's contents

const REF = new RegExp(`${ATTACHMENTS_DIR}/[^/)>\\s]+/[^)>\\s]+`, 'g');

/** One line, reduced to what matters for comparing: words, plus which picture or file it shows. */
function lineKey(line: string, prints: Prints): string {
  const files: string[] = [];
  const rest = line.replace(/!?\[[^\]]*\]\(<?(_attachments\/[^)>\s]+)>?[^)]*\)/g, (_, ref: string) => {
    // A file we could not fingerprint counts as unlike any other, so it is never mistaken for a copy.
    files.push(prints.get(ref) ?? `unknown:${ref}`);
    return ' ';
  });
  const words = rest.replace(/<!--.*?-->/g, ' ').replace(/^[\s>#]*([-*+]\s+)?/, '').toLowerCase()
    .replace(/[^\p{L}\p{N}£$€%+=<>/.:@-]+/gu, ' ').trim().replace(/^[.:-]+$|[\s.:]+$/g, '');
  return [words, ...files.map((f) => `[${f}]`)].join(' ').trim();
}

export const lineKeys = (body: string, prints: Prints = new Map()): string[] => body.split('\n').map((l) => lineKey(l, prints)).filter(Boolean);

export const hasText = (body: string): boolean => lineKeys(body).length > 0;

/** How much of `a` is also in `b`, by amount of text (0 to 1). */
export function shareIn(a: string[], b: Set<string>): number {
  let all = 0;
  let found = 0;
  for (const k of a) {
    all += k.length;
    if (b.has(k)) found += k.length;
  }
  return all ? found / all : 0;
}

/** Split into paragraphs, keeping code blocks, lists and tables whole. */
export function paragraphs(body: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fenced = false;
  const flush = () => {
    if (cur.length) out.push(cur.join('\n'));
    cur = [];
  };
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && !line.trim()) flush();
    else cur.push(line);
  }
  flush();
  return out;
}

export interface Part {
  title: string;
  body: string;
}

/**
 * Everything from every note, once: the first note whole, then from each other note the paragraphs that aren't in there yet,
 * under a heading that says where they came from. A paragraph is only left out when every line of it is already present.
 */
export function combine(parts: Part[], prints: Prints): string {
  const [first, ...rest] = parts;
  const seen = new Set(lineKeys(first.body, prints));
  const out = [first.body.trim()];
  for (const p of rest) {
    const extra = paragraphs(p.body).filter((para) => lineKeys(para, prints).some((k) => !seen.has(k)));
    if (!extra.length) continue;
    out.push(`## From “${p.title}”`, ...extra);
    for (const k of lineKeys(p.body, prints)) seen.add(k);
  }
  return `${out.filter(Boolean).join('\n\n')}\n`;
}

/** Point every picture and file link at a new place. */
export const relink = (body: string, to: Map<string, string>): string => body.replace(REF, (m) => to.get(m) ?? m);

export interface Candidate {
  id: string;
  title: string;
  body: string;
  /** Later is preferred as the one to keep. */
  modified: string;
}

export interface Match {
  keep: string;
  others: string[];
  /** True when the kept note already has everything in the others; false when they add something to it. */
  same: boolean;
}

const MIN_TEXT = 40;
export const NEAR = 0.85;

/** Notes that share lines, worth comparing closely. Cheap: only looks at lines that few notes have. */
export function possibleMatches(notes: Candidate[]): string[] {
  const at = new Map<string, Set<string>>();
  for (const n of notes) for (const k of new Set(lineKeys(relink(n.body, fileNamesOnly(n.body))))) (at.get(k) ?? at.set(k, new Set()).get(k)!).add(n.id);
  const out = new Set<string>();
  for (const ids of at.values()) if (ids.size > 1 && ids.size <= 12) for (const id of ids) out.add(id);
  return [...out];
}
// Only for the quick first look: compare files by name, before their contents have been read.
const fileNamesOnly = (body: string) => new Map(attachmentRefs(body).map((r) => [r, `${ATTACHMENTS_DIR}/x/${parseAttachmentPath(r)?.name ?? r}`]));

/** Groups of notes that are the same, or where one is (nearly) all inside another. */
export function findMatches(notes: Candidate[], prints: Prints): Match[] {
  const keyed = notes
    .map((n) => ({ n, keys: lineKeys(n.body, prints) }))
    .map((x) => ({ ...x, set: new Set(x.keys), size: x.keys.reduce((s, k) => s + k.length, 0) }))
    .filter((x) => x.size >= MIN_TEXT)
    // Longest first, then the newest: that is the one to keep.
    .sort((a, b) => b.size - a.size || b.n.modified.localeCompare(a.n.modified) || a.n.id.localeCompare(b.n.id));
  const used = new Set<string>();
  const out: Match[] = [];
  for (const [i, a] of keyed.entries()) {
    if (used.has(a.n.id)) continue;
    const same: string[] = [];
    const near: string[] = [];
    for (const b of keyed.slice(i + 1)) {
      if (used.has(b.n.id)) continue;
      if (b.keys.join('\n') === a.keys.join('\n')) same.push(b.n.id);
      else if (b.keys.length >= 3) {
        const share = shareIn(b.keys, a.set);
        if (share >= 0.9999) same.push(b.n.id);
        else if (share >= NEAR) near.push(b.n.id);
      }
    }
    if (!same.length && !near.length) continue;
    for (const id of [a.n.id, ...same, ...near]) used.add(id);
    out.push({ keep: a.n.id, others: [...near, ...same], same: near.length === 0 });
  }
  return out;
}

export const isUntitled = (title: string | undefined): boolean => !title?.trim() || /^untitled( page)?( \(\d+\))?$/i.test(title.trim());

/** A title for a note that never had one: its first line of words. */
export function titleFrom(body: string): string | undefined {
  for (const raw of body.split('\n')) {
    const line = raw
      .replace(/<!--.*?-->|!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^[\s>#*+|-]*(\[[ xX]\])?|^\s*\d+[.)]\s+/, '')
      .replace(/[*_`~|\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if ((line.match(/\p{L}/gu) ?? []).length < 3) continue;
    if (line.length <= 60) return line;
    const cut = line.slice(0, 60);
    return cut.slice(0, cut.lastIndexOf(' ') > 25 ? cut.lastIndexOf(' ') : 60).replace(/[,;:.\s-]+$/, '');
  }
  return undefined;
}
