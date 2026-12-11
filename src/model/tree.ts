import type { NodeRec } from '../store/db';
import type { PageOrderEntry, SidecarRole } from './sidecar';
import { normalize } from './order';

/** Folders in the JNote root that are not notebooks. Inbox (captures) is an ordinary top-level folder. */
export const RESERVED_ROOT_FOLDERS = new Set(['.jnote']);

export interface Index {
  rootId: string;
  byId: Map<string, NodeRec>;
  kids: Map<string, NodeRec[]>;
}

/** Build lookup tables from the stored nodes. Pages and folders pending deletion are hidden. */
export function indexNodes(nodes: NodeRec[], rootId: string): Index {
  const byId = new Map<string, NodeRec>();
  const kids = new Map<string, NodeRec[]>();
  for (const n of nodes) {
    if (n.dirty === 'trash') continue;
    byId.set(n.id, n);
    const list = kids.get(n.parentId);
    if (list) list.push(n);
    else kids.set(n.parentId, [n]);
  }
  return { rootId, byId, kids };
}

const byName = (a: NodeRec, b: NodeRec) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

function folderKids(ix: Index, id: string): NodeRec[] {
  return (ix.kids.get(id) ?? []).filter((n) => n.kind === 'folder');
}
function pageKids(ix: Index, id: string): NodeRec[] {
  return (ix.kids.get(id) ?? []).filter((n) => n.kind === 'page');
}

/** Top-level folders in the order the person set (`order` in each notebook's _notebook.json), then by name. */
export function notebooks(ix: Index): NodeRec[] {
  const rank = (f: NodeRec) => f.sidecar?.order ?? 1e9;
  return folderKids(ix, ix.rootId)
    .filter((f) => !RESERVED_ROOT_FOLDERS.has(f.name))
    .sort((a, b) => rank(a) - rank(b) || byName(a, b));
}

export function roleOf(ix: Index, folder: NodeRec): SidecarRole {
  if (folder.parentId === ix.rootId) return 'notebook';
  if (folder.role === 'group' || folder.role === 'section') return folder.role;
  // No marker file (e.g. a folder made by an AI tool): decide from what it contains.
  if (pageKids(ix, folder.id).length > 0) return 'section';
  return folderKids(ix, folder.id).length > 0 ? 'group' : 'section';
}

/** Child folders (sections and section groups) in display order. */
export function folderChildren(ix: Index, container: NodeRec): NodeRec[] {
  const kids = folderKids(ix, container.id).sort(byName);
  const order = container.sidecar?.folders ?? [];
  const rank = new Map(order.map((n, i) => [n, i]));
  return kids.sort((a, b) => (rank.get(a.name) ?? 1e9) - (rank.get(b.name) ?? 1e9) || byName(a, b));
}

export interface PageRow {
  node: NodeRec;
  level: number;
}

/** Pages directly inside a section (or a notebook), in the order stored in its sidecar. */
export function pagesOf(ix: Index, container: NodeRec | undefined): PageRow[] {
  if (!container) return [];
  const pages = pageKids(ix, container.id);
  const placed = new Set<string>();
  const rows: PageRow[] = [];
  const byPageId = new Map<string, NodeRec>();
  for (const p of pages) if (p.meta?.id && !byPageId.has(p.meta.id)) byPageId.set(p.meta.id, p);

  const listed: PageOrderEntry[] = container.sidecar?.pages ?? [];
  for (const e of listed) {
    const node = byPageId.get(e.id);
    if (node && !placed.has(node.id)) {
      placed.add(node.id);
      rows.push({ node, level: e.level });
    }
  }
  const rest = pages
    .filter((p) => !placed.has(p.id))
    .sort((a, b) => (a.meta?.created ?? '').localeCompare(b.meta?.created ?? '') || byName(a, b));
  for (const node of rest) rows.push({ node, level: 0 });

  const levels = normalize(rows.map((r) => ({ id: r.node.id, level: r.level })));
  return rows.map((r, i) => ({ node: r.node, level: levels[i].level }));
}

/** Sections directly under `container` that hold pages, plus whether `container` itself has loose pages. */
export function hasLoosePages(ix: Index, container: NodeRec): boolean {
  return pageKids(ix, container.id).length > 0;
}

/** Path of folders from the notebook down to `id` (inclusive). */
export function pathTo(ix: Index, id: string): NodeRec[] {
  const out: NodeRec[] = [];
  let cur = ix.byId.get(id);
  while (cur) {
    out.unshift(cur);
    cur = ix.byId.get(cur.parentId);
  }
  return out;
}
