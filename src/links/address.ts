/**
 * Addresses that open something in the app, so other tools (and other notes) can link here:
 *   /?p=<page id>   that page (its permanent id, which never changes)
 *   /?q=<words>     a search for those words
 * Kept in sessionStorage until used, because signing in leaves the page and comes back without them.
 */
export type Goto = { page: string } | { search: string };
const KEY = 'jnote.goto';

export function parseGoto(pathname: string, search: string): Goto | null {
  if (pathname !== '/') return null;
  const q = new URLSearchParams(search);
  const page = q.get('p')?.trim();
  if (page) return { page };
  const words = q.get('q')?.trim();
  return words ? { search: words.slice(0, 200) } : null;
}

export const pageAddress = (origin: string, metaId: string): string => `${origin}/?p=${encodeURIComponent(metaId)}`;

/** The page id in a link to this app, or undefined for any other link. */
export function pageIdIn(href: string, origin: string): string | undefined {
  try {
    const u = new URL(href, origin);
    if (u.origin !== origin) return undefined;
    const g = parseGoto(u.pathname, u.search);
    return g && 'page' in g ? g.page : undefined;
  } catch {
    return undefined;
  }
}

/** Called once as the app starts: remembers where the address points and tidies it. */
export function rememberGoto(): void {
  const g = parseGoto(location.pathname, location.search);
  if (!g) return;
  try { sessionStorage.setItem(KEY, JSON.stringify(g)); } catch { /* private window: the address still works when signed in */ }
  const u = new URL(location.href);
  u.searchParams.delete('p');
  u.searchParams.delete('q');
  history.replaceState(history.state, '', u.pathname + u.search);
}
export function takeGoto(): Goto | null {
  try {
    const g = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Goto | null;
    sessionStorage.removeItem(KEY);
    return g;
  } catch {
    return null;
  }
}
