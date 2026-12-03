import type { NodeRec } from '../store/db';
import { folderChildren, hasLoosePages, notebooks, pagesOf, roleOf, type Index, type PageRow } from './tree';

/** What the user last selected. Any part may be stale (deleted elsewhere), so it is always re-checked. */
export interface Nav {
  nb?: string;
  /** Section groups entered, outermost first. */
  trail: string[];
  sec?: string;
  page?: string;
}

export interface Tab {
  node: NodeRec;
  role: 'group' | 'section';
  /** True for the pseudo-tab showing pages that sit directly in a notebook or group. */
  loose?: boolean;
}

export interface Resolved {
  notebooks: NodeRec[];
  notebook?: NodeRec;
  trail: NodeRec[];
  container?: NodeRec;
  tabs: Tab[];
  section?: NodeRec;
  pages: PageRow[];
  page?: NodeRec;
}

export function resolveNav(ix: Index, nav: Nav): Resolved {
  const nbs = notebooks(ix);
  // With nothing chosen yet, open a real notebook rather than the Inbox or Daily ones that JNote creates itself.
  const notebook = nbs.find((n) => n.id === nav.nb) ?? nbs.find((n) => n.name !== 'Inbox' && n.name !== 'Daily') ?? nbs[0];
  if (!notebook) return { notebooks: nbs, trail: [], tabs: [], pages: [] };

  const trail: NodeRec[] = [];
  let container = notebook;
  for (const id of nav.trail) {
    const next = ix.byId.get(id);
    if (!next || next.parentId !== container.id || roleOf(ix, next) !== 'group') break;
    trail.push(next);
    container = next;
  }

  const tabs: Tab[] = folderChildren(ix, container).map((node) => ({ node, role: roleOf(ix, node) as 'group' | 'section' }));
  if (hasLoosePages(ix, container)) tabs.push({ node: container, role: 'section', loose: true });

  const sections = tabs.filter((t) => t.role === 'section');
  const section = (sections.find((t) => t.node.id === nav.sec) ?? sections[0])?.node;
  const pages = pagesOf(ix, section);
  const page = (pages.find((r) => r.node.id === nav.page) ?? pages[0])?.node;
  return { notebooks: nbs, notebook, trail, container, tabs, section, pages, page };
}
