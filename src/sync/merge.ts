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
