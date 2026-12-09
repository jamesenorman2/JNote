import { lineDiff } from '../ai/diff';

interface Hunk {
  /** Range of base lines replaced (end exclusive) and what replaces them. */
  start: number;
  end: number;
  lines: string[];
}

function hunks(base: string[], other: string): Hunk[] {
  const out: Hunk[] = [];
  let at = 0;
  let cur: Hunk | undefined;
  for (const op of lineDiff(base.join('\n'), other)) {
    if (op.type === 'same') {
      cur = undefined;
      at++;
    } else {
      cur ??= (out.push({ start: at, end: at, lines: [] }), out[out.length - 1]);
      if (op.type === 'del') { at++; cur.end = at; }
      else cur.lines.push(op.text);
    }
  }
  return out;
}

/**
 * Three-way merge by lines: `base` is the text both sides started from. Changes in different places combine;
 * if both sides changed the same (or touching) lines differently it gives up and returns null, so the caller
 * can keep both versions instead of guessing.
 */
export function merge3(base: string, ours: string, theirs: string): string | null {
  if (ours === theirs) return ours;
  if (ours === base) return theirs;
  if (theirs === base) return ours;
  const b = base.split('\n');
  const A = hunks(b, ours);
  const B = hunks(b, theirs);
  const out: string[] = [];
  let pos = 0;
  let i = 0;
  let j = 0;
  while (i < A.length || j < B.length) {
    const a = A[i];
    const c = B[j];
    let h: Hunk;
    if (a && c && a.start <= c.end && c.start <= a.end) {
      const same = a.start === c.start && a.end === c.end && a.lines.join('\n') === c.lines.join('\n');
      if (!same) return null;
      h = a; i++; j++;
    } else if (!c || (a && a.start <= c.start)) { h = a; i++; }
    else { h = c; j++; }
    out.push(...b.slice(pos, h.start), ...h.lines);
    pos = h.end;
  }
  out.push(...b.slice(pos));
  return out.join('\n');
}

type Meta = Record<string, unknown>;
const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Meta)[k])])) : v;
/** Equal as data (key order ignored). */
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
/** Fields where "both changed it differently" cannot be settled by picking one side (the text depends on them). */
const STRICT = new Set(['layout', 'canvas']);
/** Fields that are always this device's (the page's identity) or set fresh after a merge. */
const SKIP = new Set(['id', 'modified']);

/**
 * Three-way merge of page details (front matter) field by field: a change made on only one side is kept, so a rename,
 * pin or tag edit made on the other device is not lost. Tags merge as a set (additions and removals from both sides).
 * When both sides changed the same field differently this device's value wins, except layout/canvas, which return null
 * (the caller keeps both versions). Without a known base, this device's values win and the other side only fills gaps.
 */
export function mergeMeta(base: Meta | undefined, ours: Meta, theirs: Meta): Meta | null {
  const out: Meta = { ...ours };
  const keys = new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base ?? {})]);
  for (const k of keys) {
    if (SKIP.has(k)) continue;
    const o = ours[k];
    const t = theirs[k];
    if (same(o, t)) continue;
    if (k === 'tags') {
      const b = new Set(Array.isArray(base?.tags) ? (base.tags as string[]) : []);
      const os = Array.isArray(o) ? (o as string[]) : [];
      const ts = Array.isArray(t) ? (t as string[]) : [];
      const removed = base ? [...b].filter((x) => !os.includes(x) || !ts.includes(x)) : [];
      const tags = [...new Set([...os, ...ts])].filter((x) => !removed.includes(x));
      if (tags.length) out.tags = tags;
      else delete out.tags;
      continue;
    }
    let pick: unknown;
    if (!base) pick = o === undefined ? t : o;
    else if (same(o, base[k])) pick = t;
    else if (same(t, base[k])) pick = o;
    else if (STRICT.has(k)) return null;
    else pick = o;
    if (pick === undefined) delete out[k];
    else out[k] = pick;
  }
  return out;
}
