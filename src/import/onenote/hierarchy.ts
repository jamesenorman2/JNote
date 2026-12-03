import { attr, isTrue, kids, num, parseXml } from './xml';

export interface PageRef {
  /** OneNote's own id for the page (used to find its exported file). */
  id: string;
  name: string;
  created?: string;
  modified?: string;
  /** 0 = page, 1 = subpage, 2 = sub-subpage */
  level: number;
}
export interface SectionNode {
  kind: 'section';
  name: string;
  color?: string;
  locked: boolean;
  pages: PageRef[];
}
export interface GroupNode {
  kind: 'group';
  name: string;
  color?: string;
  children: Array<GroupNode | SectionNode>;
}
export interface NotebookNode {
  name: string;
  color?: string;
  children: Array<GroupNode | SectionNode>;
}
export interface Hierarchy {
  notebooks: NotebookNode[];
  /** Things deliberately left out, so the report can show them. */
  skipped: { recycleBinGroups: number; deletedPagesSections: number; pagesInSkipped: number };
}

const colour = (v: string | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);

/** Read the notebook → section group → section → page tree from OneNote's GetHierarchy XML. */
export function parseHierarchy(xml: string): Hierarchy {
  const root = parseXml(xml).documentElement;
  const skipped = { recycleBinGroups: 0, deletedPagesSections: 0, pagesInSkipped: 0 };

  const section = (el: Element): SectionNode | null => {
    const pages = kids(el, 'Page').map<PageRef>((p) => ({
      id: attr(p, 'ID') ?? '',
      name: attr(p, 'name')?.trim() || 'Untitled page',
      created: attr(p, 'dateTime'),
      modified: attr(p, 'lastModifiedTime'),
      level: Math.max(0, Math.min(2, (num(p, 'pageLevel') ?? 1) - 1)),
    }));
    if (isTrue(el, 'isDeletedPages') || isTrue(el, 'isInRecycleBin')) {
      skipped.deletedPagesSections++;
      skipped.pagesInSkipped += pages.length;
      return null;
    }
    return {
      kind: 'section',
      name: attr(el, 'name') || 'Untitled section',
      color: colour(attr(el, 'color')),
      locked: isTrue(el, 'locked') || isTrue(el, 'encrypted'),
      pages: pages.filter((p) => p.id),
    };
  };

  const children = (el: Element): Array<GroupNode | SectionNode> => {
    const out: Array<GroupNode | SectionNode> = [];
    for (const c of [...el.children]) {
      if (c.localName === 'SectionGroup') {
        if (isTrue(c, 'isRecycleBin')) {
          skipped.recycleBinGroups++;
          skipped.pagesInSkipped += c.getElementsByTagNameNS('*', 'Page').length;
          continue;
        }
        out.push({ kind: 'group', name: attr(c, 'name') || 'Untitled group', color: colour(attr(c, 'color')), children: children(c) });
      } else if (c.localName === 'Section') {
        const s = section(c);
        if (s) out.push(s);
      }
    }
    return out;
  };

  const notebooks: NotebookNode[] = [];
  for (const el of [...root.children]) {
    if (el.localName === 'Notebook') {
      notebooks.push({ name: attr(el, 'name') || attr(el, 'nickname') || 'Notebook', color: colour(attr(el, 'color')), children: children(el) });
    } else if (el.localName === 'UnfiledNotes') {
      // Side notes that are not in any notebook.
      notebooks.push({ name: 'Unfiled Notes', children: children(el) });
    }
  }
  // A single-notebook export may have the Notebook element as the root itself.
  if (root.localName === 'Notebook') {
    notebooks.push({ name: attr(root, 'name') || 'Notebook', color: colour(attr(root, 'color')), children: children(root) });
  }
  return { notebooks, skipped };
}

export function countNotebook(nb: NotebookNode): { groups: number; sections: number; pages: number } {
  const c = { groups: 0, sections: 0, pages: 0 };
  const walk = (list: Array<GroupNode | SectionNode>) => {
    for (const n of list) {
      if (n.kind === 'group') {
        c.groups++;
        walk(n.children);
      } else {
        c.sections++;
        c.pages += n.pages.length;
      }
    }
  };
  walk(nb.children);
  return c;
}
