import { isLocalId, localId, ulid } from '../lib/id';
import { fileNameFromTitle, uniqueName } from '../model/page';
import { indent, move, outdent } from '../model/order';
import { indexNodes, pagesOf } from '../model/tree';
import type { PageOrderEntry } from '../model/sidecar';
import type { JNoteDB, NodeRec } from './db';

/**
 * Everything the UI does to notes. All changes are written to the local database first (so they work offline)
 * and flagged for the sync engine to send to Drive.
 */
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

  async createPage(containerId: string, title = 'Untitled page'): Promise<string> {
    const container = await this.db.nodes.get(await this.live(containerId));
    if (!container) throw new Error('Section not found');
    containerId = container.id;
    const now = new Date().toISOString();
    const meta = { id: ulid(), title, created: now, modified: now, tags: [] as string[], layout: 'flow' as const };
    const node: NodeRec = {
      id: localId(), kind: 'page', parentId: containerId, loaded: true, dirty: 'create', meta,
      name: uniqueName(fileNameFromTitle(title), await this.siblingNames(containerId)),
    };
    const list = await this.currentOrder(container); // before adding the page, so it is not listed twice
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      await this.db.nodes.put(node);
      await this.db.bodies.put({ id: node.id, body: '', rev: 1 });
    });
    await this.saveOrder(container.id, [...list, { id: meta.id, level: 0 }]);
    this.onChange();
    return node.id;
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

  /** Delete a page, section, group or notebook. Synced items go to Drive's bin, so they can be recovered there. */
  async deleteNode(nodeId: string): Promise<void> {
    const id = await this.live(nodeId);
    const node = await this.db.nodes.get(id);
    if (!node) return;
    if (isLocalId(id)) await this.db.removeSubtree(id);
    else await this.db.nodes.put({ ...node, dirty: 'trash' });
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
