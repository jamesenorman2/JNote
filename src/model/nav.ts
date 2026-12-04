import type { NodeRec } from '../store/db';
import { folderChildren, notebooks, pagesOf, type Index, type PageRow } from './tree';

/**
 * What the user last selected and which folders are expanded. Any part may be stale (deleted elsewhere),
 * so it is always re-checked against what exists.
 */
export interface Nav {
  /** Expanded folders. */
  open: string[];
  /** A folder selected without a page (where "Add page" goes when no page is selected). */
  folder?: string;
  page?: string;
}

/** One line of the outline on the left: a folder or a page, indented by how deep it sits. */
export interface OutlineRow {
  kind: 'folder' | 'page';
  node: NodeRec;
  depth: number;
  /** Folders only. */
  open?: boolean;
  /** Folders only: nothing inside yet. */
  empty?: boolean;
  /** Folders only: how many pages are inside, sub-folders included. */
  count?: number;
}

export interface Resolved {
  /** Top-level folders (Projects, Proposals, Handbook, …), alphabetically. */
  top: NodeRec[];
  rows: OutlineRow[];
  /** Folders that are expanded after dropping stale entries. */
  open: Set<string>;
  page?: NodeRec;
  /** Where new pages and folders go: the folder last clicked, otherwise the folder holding the selected page. */
  folder?: NodeRec;
  /** The folder last clicked in the outline (highlighted there), if any. */
  picked?: NodeRec;
  /** The pages of `folder`, in order (what Print/Share folder and page ordering work on). */
  pages: PageRow[];
}

const hasContent = (ix: Index, f: NodeRec) => (ix.kids.get(f.id) ?? []).length > 0;

/** Every folder and page under the top-level folders, to any depth, with only the expanded folders opened up. */
export function buildOutline(ix: Index, open: ReadonlySet<string>): OutlineRow[] {
  const out: OutlineRow[] = [];
  const walk = (folder: NodeRec, depth: number) => {
    for (const f of folderChildren(ix, folder)) {
      const isOpen = open.has(f.id);
      out.push({ kind: 'folder', node: f, depth, open: isOpen, empty: !hasContent(ix, f), count: pagesBelow(ix, f).length });
      if (isOpen) walk(f, depth + 1);
    }
    for (const { node, level } of pagesOf(ix, folder)) out.push({ kind: 'page', node, depth: depth + level });
  };
  for (const t of notebooks(ix)) {
    const isOpen = open.has(t.id);
    out.push({ kind: 'folder', node: t, depth: 0, open: isOpen, empty: !hasContent(ix, t), count: pagesBelow(ix, t).length });
    if (isOpen) walk(t, 1);
  }
  return out;
}

/** Every page below a folder (its own pages after those of its sub-folders, in outline order), as printable/shareable rows. */
export function pagesBelow(ix: Index, folder: NodeRec): PageRow[] {
  const out: PageRow[] = [];
  const walk = (f: NodeRec) => {
    for (const sub of folderChildren(ix, f)) walk(sub);
    out.push(...pagesOf(ix, f));
  };
  walk(folder);
  return out;
}

export function resolveNav(ix: Index, nav: Nav): Resolved {
  const top = notebooks(ix);
  const exists = (id?: string) => (id ? ix.byId.get(id) : undefined);
  const page = exists(nav.page)?.kind === 'page' ? exists(nav.page) : undefined;
  const picked = exists(nav.folder)?.kind === 'folder' ? exists(nav.folder) : undefined;
  let folder = picked ?? (page ? ix.byId.get(page.parentId) : undefined);
  const open = new Set(nav.open.filter((id) => exists(id)?.kind === 'folder'));

  // Nothing chosen yet (first run, or everything saved was deleted): open the first real top-level folder.
  if (!page && !folder && open.size === 0) {
    const first = top.find((t) => t.name !== 'Inbox') ?? top[0];
    if (first) {
      folder = first;
      open.add(first.id);
    }
  }
  return { top, rows: buildOutline(ix, open), open, page, folder, picked, pages: pagesOf(ix, folder) };
}
