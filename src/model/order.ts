import type { PageOrderEntry } from './sidecar';

/** Max subpage depth. OneNote allows 3 levels (page, subpage, sub-subpage). */
export const MAX_LEVEL = 2;

/** Make levels valid: the first is 0, and a level never jumps more than one deeper than the item before. */
export function normalize(list: PageOrderEntry[]): PageOrderEntry[] {
  let prev = -1;
  return list.map((e) => {
    const level = Math.max(0, Math.min(MAX_LEVEL, e.level, prev + 1));
    prev = level;
    return { id: e.id, level };
  });
}

/** [start, end) of an item plus the subpages beneath it. */
function block(list: PageOrderEntry[], i: number): [number, number] {
  let end = i + 1;
  while (end < list.length && list[end].level > list[i].level) end++;
  return [i, end];
}

export function indent(list: PageOrderEntry[], id: string): PageOrderEntry[] {
  const i = list.findIndex((e) => e.id === id);
  if (i <= 0 || list[i].level > list[i - 1].level) return list; // needs a previous page to nest under
  const [s, e] = block(list, i);
  if (Math.max(...list.slice(s, e).map((x) => x.level)) + 1 > MAX_LEVEL) return list;
  return normalize(list.map((x, k) => (k >= s && k < e ? { ...x, level: x.level + 1 } : x)));
}

export function outdent(list: PageOrderEntry[], id: string): PageOrderEntry[] {
  const i = list.findIndex((e) => e.id === id);
  if (i < 0 || list[i].level === 0) return list;
  const [s, e] = block(list, i);
  return normalize(list.map((x, k) => (k >= s && k < e ? { ...x, level: x.level - 1 } : x)));
}

/** Move a page (with its subpages) past the neighbouring page at the same level. */
export function move(list: PageOrderEntry[], id: string, dir: -1 | 1): PageOrderEntry[] {
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return list;
  const [s, e] = block(list, i);
  const level = list[i].level;
  if (dir === -1) {
    let j = s - 1;
    while (j >= 0 && list[j].level > level) j--;
    if (j < 0 || list[j].level < level) return list;
    const [ps] = block(list, j);
    return normalize([...list.slice(0, ps), ...list.slice(s, e), ...list.slice(ps, s), ...list.slice(e)]);
  }
  if (e >= list.length || list[e].level < level) return list;
  const [ns, ne] = block(list, e);
  return normalize([...list.slice(0, s), ...list.slice(ns, ne), ...list.slice(s, e), ...list.slice(ne)]);
}

/**
 * Drag and drop: put a page (with its subpages) just before or after another page.
 * The dragged page takes the level of the page it is dropped on (so dropping on a subpage makes it a subpage).
 * Dropping a page onto itself or into its own subpages does nothing.
 */
export function moveTo(list: PageOrderEntry[], id: string, targetId: string, pos: 'before' | 'after'): PageOrderEntry[] {
  const i = list.findIndex((e) => e.id === id);
  const t = list.findIndex((e) => e.id === targetId);
  if (i < 0 || t < 0) return list;
  const [s, e] = block(list, i);
  if (t >= s && t < e) return list;
  const moving = list.slice(s, e);
  const rest = [...list.slice(0, s), ...list.slice(e)];
  const ti = rest.findIndex((x) => x.id === targetId);
  const level = rest[ti].level;
  const at = pos === 'before' ? ti : block(rest, ti)[1];
  const shift = level - moving[0].level;
  const placed = moving.map((x) => ({ ...x, level: Math.max(0, x.level + shift) }));
  return normalize([...rest.slice(0, at), ...placed, ...rest.slice(at)]);
}
