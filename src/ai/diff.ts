export type DiffOp = { type: 'same' | 'add' | 'del'; text: string } | { type: 'skip'; count: number };

/** Line-by-line difference (longest common subsequence). Very large inputs fall back to "replace everything". */
export function lineDiff(before: string, after: string): Array<{ type: 'same' | 'add' | 'del'; text: string }> {
  const a = before.split('\n');
  const b = after.split('\n');
  // Trim the shared start and end so the table below stays small for typical edits.
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const am = a.slice(s, a.length - e);
  const bm = b.slice(s, b.length - e);
  const out: Array<{ type: 'same' | 'add' | 'del'; text: string }> = a.slice(0, s).map((text) => ({ type: 'same', text }));
  if (am.length * bm.length > 4_000_000) {
    out.push(...am.map((text) => ({ type: 'del' as const, text })), ...bm.map((text) => ({ type: 'add' as const, text })));
  } else {
    const w = bm.length + 1;
    const t = new Uint32Array((am.length + 1) * w);
    for (let i = am.length - 1; i >= 0; i--)
      for (let j = bm.length - 1; j >= 0; j--) t[i * w + j] = am[i] === bm[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < am.length && j < bm.length) {
      if (am[i] === bm[j]) { out.push({ type: 'same', text: am[i] }); i++; j++; }
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) out.push({ type: 'del', text: am[i++] });
      else out.push({ type: 'add', text: bm[j++] });
    }
    while (i < am.length) out.push({ type: 'del', text: am[i++] });
    while (j < bm.length) out.push({ type: 'add', text: bm[j++] });
  }
  out.push(...a.slice(a.length - e).map((text) => ({ type: 'same' as const, text })));
  return out;
}

/** Fold long unchanged stretches into "… N unchanged lines …", keeping `context` lines around each change. */
export function withContext(ops: Array<{ type: 'same' | 'add' | 'del'; text: string }>, context = 2): DiffOp[] {
  const keep = ops.map((o) => o.type !== 'same');
  const near = ops.map((_, i) => keep.slice(Math.max(0, i - context), i + context + 1).some(Boolean));
  const out: DiffOp[] = [];
  let skipped = 0;
  ops.forEach((o, i) => {
    if (near[i]) {
      if (skipped) out.push({ type: 'skip', count: skipped });
      skipped = 0;
      out.push(o);
    } else skipped++;
  });
  if (skipped) out.push({ type: 'skip', count: skipped });
  return out;
}

export const hasChanges = (before: string, after: string): boolean => before.replace(/\s+$/, '') !== after.replace(/\s+$/, '');
