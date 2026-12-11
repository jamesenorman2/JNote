import { isLocalId, localId, ulid } from '../lib/id';
import { fileNameFromTitle, uniqueName, type PageMeta } from '../model/page';
import { indent, move, moveTo, outdent } from '../model/order';
import { folderChildren, indexNodes, notebooks, pagesOf } from '../model/tree';
import type { PageOrderEntry } from '../model/sidecar';
import { boxesToHeader, canvasToFlow, flowToCanvas, joinBlocks, parseBoxes, splitBlocks, type Box } from '../model/canvas';
import type { BodyRec, JNoteDB, NodeRec } from './db';

/**
 * Everything the UI does to notes. All changes are written to the local database first (so they work offline)
 * and flagged for the sync engine to send to Drive.
 */
/** Puts a change back. Resolves false when it can no longer be undone locally (e.g. the deletion already reached Drive). */
export type Undo = () => Promise<boolean>;

export class Repo {
  constructor(
    private readonly db: JNoteDB,
    private readonly rootId: string,
    /** Called after each change so syncing can be scheduled. */
    private readonly onChange: () => void = () => {},
  ) {}

  /** UI code may still hold a temporary id that sync has since replaced; this finds the node's current id. */
  private live(id: string): Promise<string> {
    return this.db.currentId(id);
  }

  private async siblingNames(parentId: string, exceptId?: string): Promise<string[]> {
    const sibs = await this.db.nodes.where('parentId').equals(parentId).toArray();
    return sibs.filter((s) => s.id !== exceptId && s.dirty !== 'trash').map((s) => s.name);
  }

  async createNotebook(name: string): Promise<string> {
    return this.createFolder(this.rootId, name, 'notebook');
  }

  async createFolder(parentId: string, name: string, role: 'notebook' | 'group' | 'section'): Promise<string> {
    const clean = uniqueName(fileNameFromTitle(name), await this.siblingNames(parentId));
    const node: NodeRec = {
      id: localId(), kind: 'folder', parentId, name: clean, role,
      sidecar: {}, sidecarDirty: true, dirty: 'create',
    };
    await this.db.nodes.put(node);
    this.onChange();
    return node.id;
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const node = await this.db.nodes.get(await this.live(id));
    if (!node) return;
    const clean = uniqueName(fileNameFromTitle(name), await this.siblingNames(node.parentId, id));
    if (clean === node.name) return;
    await this.db.nodes.put({ ...node, name: clean, dirty: node.dirty === 'create' ? 'create' : 'update' });
    this.onChange();
  }

  /** Move a folder under another parent (never into itself or its own sub-folders). */
  async moveFolder(id: string, newParentId: string): Promise<boolean> {
    const node = await this.db.nodes.get(await this.live(id));
    const parentId = newParentId === this.rootId ? this.rootId : await this.live(newParentId);
    const parent = parentId === this.rootId ? undefined : await this.db.nodes.get(parentId);
    if (!node || node.kind !== 'folder' || (!parent && parentId !== this.rootId)) return false;
    if (node.parentId === parentId || node.id === parentId) return false;
    for (let p = parent; p; p = await this.db.nodes.get(p.parentId)) if (p.id === node.id) return false;
    const name = uniqueName(node.name, await this.siblingNames(parentId, node.id));
    await this.db.nodes.put({ ...node, parentId, name, dirty: node.dirty === 'create' ? 'create' : 'update' });
    this.onChange();
    return true;
  }

  /** One level up: becomes a sibling of its current parent. Not possible for a notebook. */
  async promoteFolder(id: string): Promise<boolean> {
    const node = await this.db.nodes.get(await this.live(id));
    if (!node || node.parentId === this.rootId) return false;
    const parent = await this.db.nodes.get(node.parentId);
    return parent ? this.moveFolder(node.id, parent.parentId) : false;
  }

  /** One level down: nests inside the folder directly above it in the list. Not possible for the first one. */
  async demoteFolder(id: string): Promise<boolean> {
    const node = await this.db.nodes.get(await this.live(id));
    const above = node && (await this.previousSibling(node));
    return above ? this.moveFolder(node!.id, above.id) : false;
  }

  /** The folder shown just above this one among its siblings, if any. */
  async previousSibling(node: NodeRec): Promise<NodeRec | undefined> {
    const sibs = await this.db.nodes.where('parentId').equals(node.parentId).toArray();
    const ix = indexNodes(sibs, node.parentId);
    const container = await this.db.nodes.get(node.parentId);
    const list = node.parentId === this.rootId ? notebooks(ix) : container ? folderChildren(ix, container) : [];
    const i = list.findIndex((n) => n.id === node.id);
    return i > 0 ? list[i - 1] : undefined;
  }

  async createPage(containerId: string, title = 'Untitled page'): Promise<string> {
    return this.createPageWith(containerId, { title });
  }

  /** Create a page with content already in it (captures). */
  async createPageWith(
    containerId: string,
    opts: { title: string; body?: string; tags?: string[]; extra?: Record<string, unknown>; fileName?: string; created?: string },
  ): Promise<string> {
    const container = await this.db.nodes.get(await this.live(containerId));
    if (!container) throw new Error('Section not found');
    containerId = container.id;
    const now = new Date().toISOString();
    const meta = { ...opts.extra, id: ulid(), title: opts.title, created: opts.created ?? now, modified: now, tags: opts.tags ?? [], layout: 'flow' as const };
    const node: NodeRec = {
      id: localId(), kind: 'page', parentId: containerId, loaded: true, dirty: 'create', meta,
      name: uniqueName(opts.fileName ?? fileNameFromTitle(opts.title), await this.siblingNames(containerId)),
    };
    const list = await this.currentOrder(container); // before adding the page, so it is not listed twice
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      await this.db.nodes.put(node);
      await this.db.bodies.put({ id: node.id, body: opts.body ?? '', rev: 1 });
    });
    await this.saveOrder(container.id, [...list, { id: meta.id, level: 0 }]);
    this.onChange();
    return node.id;
  }

  private async childFolder(parentId: string, name: string): Promise<NodeRec | undefined> {
    return (await this.db.nodes.where('parentId').equals(parentId).toArray()).find(
      (n) => n.kind === 'folder' && n.dirty !== 'trash' && n.name.toLowerCase() === name.toLowerCase(),
    );
  }

  /** The Inbox folder (where captures arrive), created if it does not exist yet. */
  async inboxId(): Promise<string> {
    return (await this.childFolder(this.rootId, 'Inbox'))?.id ?? (await this.createFolder(this.rootId, 'Inbox', 'notebook'));
  }


  async setPageBody(pageId: string, body: string): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, this.db.kv, async () => {
      const id = await this.live(pageId);
      const node = await this.db.nodes.get(id);
      const cur = await this.db.bodies.get(id);
      if (!node || !cur || cur.body === body) return;
      await this.db.bodies.put({ ...cur, body }); // rev unchanged: this edit came from the editor itself
      await this.db.nodes.put({
        ...node, meta: { ...node.meta, modified: new Date().toISOString() },
        dirty: node.dirty === 'create' ? 'create' : 'update',
      });
    });
    this.onChange();
  }

  /** Replace the page text with a different version (e.g. an older one). The editor reloads to show it. */
  async replacePageBody(pageId: string, body: string, title?: string): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const id = await this.live(pageId);
      const node = await this.db.nodes.get(id);
      const cur = await this.db.bodies.get(id);
      if (!node || !cur) return;
      await this.db.bodies.put({ ...cur, body, rev: cur.rev + 1 });
      await this.db.nodes.put({
        ...node, meta: { ...node.meta, ...(title ? { title } : {}), modified: new Date().toISOString() },
        dirty: node.dirty === 'create' ? 'create' : 'update',
      });
    });
    this.onChange();
  }

  /** Save a canvas page: the text boxes' Markdown plus where each one sits. */
  async setPageCanvas(pageId: string, blocks: string[], boxes: Box[]): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const id = await this.live(pageId);
      const node = await this.db.nodes.get(id);
      const cur = await this.db.bodies.get(id);
      if (!node || !cur) return;
      const body = joinBlocks(blocks);
      const header = boxesToHeader(boxes);
      if (cur.body === body && JSON.stringify(node.meta?.canvas) === JSON.stringify(header)) return;
      await this.db.bodies.put({ ...cur, body }); // rev unchanged: the canvas itself made this edit
      await this.db.nodes.put({
        ...node, meta: { ...node.meta, layout: 'canvas', canvas: header, modified: new Date().toISOString() },
        dirty: node.dirty === 'create' ? 'create' : 'update',
      });
    });
    this.onChange();
  }

  /** Switch a page between flow and canvas. The editor reloads to show the new layout. */
  async setPageLayout(pageId: string, layout: 'flow' | 'canvas'): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const id = await this.live(pageId);
      const node = await this.db.nodes.get(id);
      const cur = await this.db.bodies.get(id);
      if (!node || !cur || (node.meta?.layout ?? 'flow') === layout) return;
      const meta: PageMeta = { ...node.meta, layout, modified: new Date().toISOString() };
      let body: string;
      if (layout === 'canvas') {
        const c = flowToCanvas(cur.body);
        body = joinBlocks(c.blocks);
        meta.canvas = boxesToHeader(c.boxes);
      } else {
        body = canvasToFlow(splitBlocks(cur.body), parseBoxes(node.meta?.canvas));
        delete meta.canvas;
      }
      await this.db.bodies.put({ ...cur, body, rev: cur.rev + 1 });
      await this.db.nodes.put({ ...node, meta, dirty: node.dirty === 'create' ? 'create' : 'update' });
    });
    this.onChange();
  }

  async setPageTitle(pageId: string, title: string): Promise<void> {
    const id = await this.live(pageId);
    const node = await this.db.nodes.get(id);
    if (!node || node.meta?.title === title) return;
    const wanted = fileNameFromTitle(title);
    const sameBase = node.name.toLowerCase().replace(/ \(\d+\)$/, '') === wanted.toLowerCase();
    const name = sameBase ? node.name : uniqueName(wanted, await this.siblingNames(node.parentId, id));
    await this.db.nodes.put({
      ...node, name, meta: { ...node.meta, title, modified: new Date().toISOString() },
      dirty: node.dirty === 'create' ? 'create' : 'update',
    });
    this.onChange();
  }

  async setPageTags(pageId: string, tags: string[]): Promise<void> {
    const id = await this.live(pageId);
    const node = await this.db.nodes.get(id);
    if (!node) return;
    const clean = [...new Set(tags.map((t) => t.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')).filter(Boolean))];
    if (JSON.stringify(clean) === JSON.stringify(node.meta?.tags ?? [])) return;
    await this.db.nodes.put({
      ...node, meta: { ...node.meta, tags: clean, modified: new Date().toISOString() },
      dirty: node.dirty === 'create' ? 'create' : 'update',
    });
    this.onChange();
  }

  /** Pin a page to the top of the library (kept as `pinned: true` in its front matter, so it syncs and travels with the file). */
  /** Bookmark colour of a page (undefined = none). Travels in the page's front matter, so it syncs. */
  async setPageColor(pageId: string, color: string | undefined): Promise<void> {
    const id = await this.live(pageId);
    const node = await this.db.nodes.get(id);
    if (!node || node.kind !== 'page' || node.meta?.color === color) return;
    await this.db.nodes.put({
      ...node, meta: { ...node.meta, color, modified: new Date().toISOString() },
      dirty: node.dirty === 'create' ? 'create' : 'update',
    });
    this.onChange();
  }

  /** Bookmark colour of a folder or notebook. Kept in its _notebook/_section/_group.json. */
  async setFolderColor(folderId: string, color: string | undefined): Promise<void> {
    const node = await this.db.nodes.get(await this.live(folderId));
    if (!node || node.kind !== 'folder' || node.sidecar?.color === color) return;
    const sidecar = { ...node.sidecar, color };
    if (!color) delete sidecar.color;
    await this.db.nodes.put({ ...node, sidecar, sidecarDirty: true });
    this.onChange();
  }

  async setPagePinned(pageId: string, pinned: boolean): Promise<void> {
    const id = await this.live(pageId);
    const node = await this.db.nodes.get(id);
    if (!node || node.kind !== 'page' || !!node.meta?.pinned === pinned) return;
    await this.db.nodes.put({
      ...node, meta: { ...node.meta, pinned: pinned ? true : undefined, modified: new Date().toISOString() },
      dirty: node.dirty === 'create' ? 'create' : 'update',
    });
    this.onChange();
  }

  /** Move a page into another section (or any folder). Its attachments follow when the change reaches Drive. */
  async movePage(pageNodeId: string, targetId: string): Promise<void> {
    const id = await this.live(pageNodeId);
    const page = await this.db.nodes.get(id);
    const target = await this.db.nodes.get(await this.live(targetId));
    if (!page || page.kind !== 'page' || !target || target.kind !== 'folder' || target.name === '.jnote') return;
    if (page.parentId === target.id) return;
    const from = await this.db.nodes.get(page.parentId);
    const name = uniqueName(fileNameFromTitle(page.meta?.title ?? page.name), await this.siblingNames(target.id));
    const metaId = page.meta?.id;
    const targetOrder = await this.currentOrder(target);
    await this.db.nodes.put({ ...page, parentId: target.id, name, dirty: page.dirty === 'create' ? 'create' : 'update' });
    if (from && metaId) await this.saveOrder(from.id, (await this.currentOrder(from)).filter((e) => e.id !== metaId));
    if (metaId) await this.saveOrder(target.id, [...targetOrder.filter((e) => e.id !== metaId), { id: metaId, level: 0 }]);
    this.onChange();
  }

  /** Delete a page, section, group or notebook. Synced items go to Drive's bin, so they can be recovered there. */
  async deleteNode(nodeId: string): Promise<Undo | undefined> {
    const id = await this.live(nodeId);
    const node = await this.db.nodes.get(id);
    if (!node) return;
    if (isLocalId(id)) {
      // Never uploaded: keep a copy of everything below it so Undo can put it all back.
      const nodes: NodeRec[] = [];
      for (const stack = [id]; stack.length; ) {
        const cur = stack.pop()!;
        const rec = await this.db.nodes.get(cur);
        if (rec) nodes.push(rec);
        stack.push(...(await this.db.nodes.where('parentId').equals(cur).primaryKeys()));
      }
      const bodies = (await this.db.bodies.bulkGet(nodes.map((x) => x.id))).filter((b): b is BodyRec => !!b);
      await this.db.removeSubtree(id);
      this.onChange();
      return async () => {
        if (await this.db.nodes.get(id)) return true;
        await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
          await this.db.nodes.bulkPut(nodes);
          await this.db.bodies.bulkPut(bodies);
        });
        this.onChange();
        return true;
      };
    }
    await this.db.nodes.put({ ...node, dirty: 'trash' });
    this.onChange();
    // Undo works while the deletion has not reached Drive; after that it is in the Bin (the caller restores it from there).
    return async () => {
      const cur = await this.db.nodes.get(id);
      if (!cur || cur.dirty !== 'trash') return false;
      await this.db.nodes.put({ ...cur, dirty: node.dirty });
      this.onChange();
      return true;
    };
  }

  // ---- notebook order ---------------------------------------------------------------------

  /** Put a notebook before/after another one. The order is kept in each notebook's _notebook.json, so it syncs. */
  async placeNotebook(nodeId: string, targetId: string, pos: 'before' | 'after'): Promise<void> {
    const list = await this.notebookList();
    const id = await this.live(nodeId);
    const target = await this.live(targetId);
    if (id === target || !list.some((n) => n.id === id) || !list.some((n) => n.id === target)) return;
    const rest = list.filter((n) => n.id !== id);
    const at = rest.findIndex((n) => n.id === target) + (pos === 'after' ? 1 : 0);
    rest.splice(at, 0, list.find((n) => n.id === id)!);
    await this.saveNotebookOrder(rest);
  }

  /** Move a notebook one place up (-1) or down (+1). Returns false at either end. */
  async moveNotebook(nodeId: string, step: -1 | 1): Promise<boolean> {
    const list = await this.notebookList();
    const id = await this.live(nodeId);
    const i = list.findIndex((n) => n.id === id);
    const j = i + step;
    if (i < 0 || j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j], list[i]];
    await this.saveNotebookOrder(list);
    return true;
  }

  private async notebookList(): Promise<NodeRec[]> {
    const tops = (await this.db.nodes.where('parentId').equals(this.rootId).toArray()).filter((n) => n.dirty !== 'trash');
    return notebooks(indexNodes(tops, this.rootId));
  }

  private async saveNotebookOrder(list: NodeRec[]): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, async () => {
      for (const [i, n] of list.entries()) {
        const cur = await this.db.nodes.get(n.id);
        if (!cur || cur.sidecar?.order === i) continue;
        await this.db.nodes.put({ ...cur, sidecar: { ...cur.sidecar, order: i }, sidecarDirty: true });
      }
    });
    this.onChange();
  }

  // ---- page order within a section -------------------------------------------------------

  private async currentOrder(container: NodeRec): Promise<PageOrderEntry[]> {
    const sibs = await this.db.nodes.where('parentId').equals(container.id).toArray();
    const ix = indexNodes([container, ...sibs], this.rootId);
    return pagesOf(ix, container)
      .filter((r) => r.node.meta?.id)
      .map((r) => ({ id: r.node.meta!.id!, level: r.level }));
  }

  private async saveOrder(containerId: string, pages: PageOrderEntry[]): Promise<void> {
    const c = await this.db.nodes.get(containerId);
    if (!c) return;
    await this.db.nodes.put({ ...c, sidecar: { ...c.sidecar, pages }, sidecarDirty: true });
  }

  /** Drag and drop: place a page before or after another page in the same section. */
  async placePage(pageNodeId: string, targetNodeId: string, pos: 'before' | 'after'): Promise<void> {
    const page = await this.db.nodes.get(await this.live(pageNodeId));
    const target = await this.db.nodes.get(await this.live(targetNodeId));
    const container = page && (await this.db.nodes.get(page.parentId));
    if (!page?.meta?.id || !target?.meta?.id || !container || target.parentId !== page.parentId) return;
    const list = await this.currentOrder(container);
    const next = moveTo(list, page.meta.id, target.meta.id, pos);
    if (JSON.stringify(next) === JSON.stringify(list)) return;
    await this.saveOrder(container.id, next);
    this.onChange();
  }

  async reorderPage(pageNodeId: string, action: 'up' | 'down' | 'indent' | 'outdent'): Promise<void> {
    const page = await this.db.nodes.get(await this.live(pageNodeId));
    const container = page && (await this.db.nodes.get(page.parentId));
    if (!page?.meta?.id || !container) return;
    const list = await this.currentOrder(container);
    const id = page.meta.id;
    const next =
      action === 'up' ? move(list, id, -1) : action === 'down' ? move(list, id, 1)
      : action === 'indent' ? indent(list, id) : outdent(list, id);
    if (JSON.stringify(next) === JSON.stringify(list)) return;
    await this.saveOrder(container.id, next);
    this.onChange();
  }
}
