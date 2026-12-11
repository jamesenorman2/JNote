import { plainText } from '../search/search';

/** The first words of a page, for cards and the page list (no Markdown, pictures, links or canvas markers). */
export function snippetOf(body: string, max = 160): string {
  const text = plainText(body.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text;
}

/** The path of the first picture on a page (`![alt](path)`), skipping web addresses (they may be slow or gone). */
export function firstImage(body: string): string | undefined {
  for (const m of body.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g)) {
    const path = m[1] ?? m[2];
    if (!/^[a-z]+:/i.test(path)) return path;
  }
  return undefined;
}

/** True when the page has at least one unticked to-do (`- [ ] …`). */
export const hasOpenTodo = (body: string): boolean => /^\s*[-*]\s\[ \]\s+\S/m.test(body);

/** True when an ISO time falls on the same local calendar day as `now`. */
export function isSameDay(iso: string | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/** "14:05" today, "Yesterday", "3 Dec" this year, else "3 Dec 2024". */
export function shortDate(iso: string | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (isSameDay(iso, now)) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (isSameDay(iso, y)) return 'Yesterday';
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The page next to `currentId` in a flat list (wrapping is not done: at either end there is nothing). */
export function neighbour<T extends { id: string }>(list: T[], currentId: string | undefined, step: 1 | -1): T | undefined {
  const i = list.findIndex((x) => x.id === currentId);
  return i < 0 ? undefined : list[i + step];
}
