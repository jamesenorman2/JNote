import { indexNodes } from '../model/tree';
import type { JNoteDB, NodeRec } from '../store/db';
import { docForPage, plainText, SearchIndex, type Hit, type SearchDoc, type SearchFilter } from './search';

const SNAPSHOT_KEY = 'search-index';
const SNAPSHOT_VERSION = 1;

interface Snapshot {
  v: number;
  json: string;
  sigs: Record<string, string>;
}

export interface SearchStatus {
  /** True once every page has been looked at (results before that may be missing pages). */
  ready: boolean;
  indexed: number;
  total: number;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * The search index for the whole library, kept for as long as the app is open.
 * It is built once in the background (in small slices so typing and scrolling stay smooth), updated page by page
 * whenever notes change, and saved so the next launch only has to look at what changed.
 */
export class SearchService {
  private index = new SearchIndex();
  private sigs = new Map<string, string>();
  private plain = new Map<string, string>();
  private files = new Map<string, Array<{ name: string; text: string }>>();
  private dirtyBodies = new Set<string>();
  private dirtyFiles = new Set<string>();
  private listeners = new Set<() => void>();
  private running: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private unhook: Array<() => void> = [];
  private stopped = false;
  private unsaved = false;
  private version = 0;
  status: SearchStatus = { ready: false, indexed: 0, total: 0 };
  /** What the app is quietly doing for search right now (e.g. fetching attached documents), for display. */
  background: string | undefined;

  constructor(
    private readonly db: JNoteDB,
    private readonly rootId: string,
    private readonly opts: { chunk?: number; saveAfterMs?: number } = {},
  ) {}

  start(): void {
    this.stopped = false;
    if (this.unhook.length === 0) this.hook();
    this.running = this.running.then(() => this.init()).catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.saveTimer);
    this.unhook.forEach((u) => u());
    this.unhook = [];
  }

  /** For useSyncExternalStore: changes whenever results could differ. */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  snapshot = (): number => this.version;
  private notify(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  get docs(): SearchDoc[] {
    return this.index.docs;
  }

  setBackground(text: string | undefined): void {
    if (this.background === text) return;
    this.background = text;
    this.notify();
  }

  search(query: string, filter: SearchFilter = {}, limit = 100): Hit[] {
    return this.index.search(query, filter, limit);
  }

  /** Bring the index up to date right now and wait for it (used by tests and after bulk changes). */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.running = this.running.then(() => this.refresh()).catch(() => {});
    return this.running as Promise<void>;
  }

  /** Save the index now rather than waiting for things to go quiet. */
  async save(): Promise<void> {
    await this.running;
    if (!this.unsaved || !this.status.ready || this.stopped) return;
    this.unsaved = false;
    const snap: Snapshot = { v: SNAPSHOT_VERSION, json: this.index.serialise(), sigs: Object.fromEntries(this.sigs) };
    await this.db.setKv(SNAPSHOT_KEY, snap);
  }

  // ---- change tracking --------------------------------------------------------------

  private hook(): void {
    const later = () => this.schedule();
    const onNode = () => later();
    this.db.nodes.hook('creating', onNode);
    this.db.nodes.hook('updating', onNode as never);
    this.db.nodes.hook('deleting', onNode);
    const body = (key: string) => { this.dirtyBodies.add(key); later(); };
    const onBodyCreate = (key: string) => body(key);
    const onBodyUpdate = (_m: unknown, key: string) => body(key);
    const onBodyDelete = (key: string) => body(key);
    this.db.bodies.hook('creating', onBodyCreate as never);
    this.db.bodies.hook('updating', onBodyUpdate as never);
    this.db.bodies.hook('deleting', onBodyDelete as never);
    const file = (pageId?: string) => { if (pageId) this.dirtyFiles.add(pageId); later(); };
    const onFileCreate = (_k: string, obj: { pageId?: string }) => file(obj.pageId);
    const onFileUpdate = (_m: unknown, _k: string, obj: { pageId?: string }) => file(obj.pageId);
    const onFileDelete = (_k: string, obj: { pageId?: string }) => file(obj.pageId);
    this.db.extracted.hook('creating', onFileCreate as never);
    this.db.extracted.hook('updating', onFileUpdate as never);
    this.db.extracted.hook('deleting', onFileDelete as never);
    this.unhook.push(
      () => this.db.nodes.hook('creating').unsubscribe(onNode),
      () => this.db.nodes.hook('updating').unsubscribe(onNode as never),
      () => this.db.nodes.hook('deleting').unsubscribe(onNode),
      () => this.db.bodies.hook('creating').unsubscribe(onBodyCreate as never),
      () => this.db.bodies.hook('updating').unsubscribe(onBodyUpdate as never),
      () => this.db.bodies.hook('deleting').unsubscribe(onBodyDelete as never),
      () => this.db.extracted.hook('creating').unsubscribe(onFileCreate as never),
      () => this.db.extracted.hook('updating').unsubscribe(onFileUpdate as never),
      () => this.db.extracted.hook('deleting').unsubscribe(onFileDelete as never),
    );
  }

  private schedule(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.running = this.running.then(() => this.refresh()).catch(() => {});
    }, 300);
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save().catch(() => {}), this.opts.saveAfterMs ?? 20_000);
  }

  // ---- building ---------------------------------------------------------------------

  private async init(): Promise<void> {
    try {
      const snap = await this.db.getKv<Snapshot>(SNAPSHOT_KEY);
      if (snap && snap.v === SNAPSHOT_VERSION && typeof snap.json === 'string') {
        this.index = SearchIndex.restore(snap.json);
        this.sigs = new Map(Object.entries(snap.sigs));
      }
    } catch {
      this.index = new SearchIndex();
      this.sigs = new Map();
    }
    // Every page's text, read in slices so the screen stays responsive.
    const ids = (await this.db.bodies.toCollection().primaryKeys()) as string[];
    for (let i = 0; i < ids.length && !this.stopped; i += 200) {
      const recs = await this.db.bodies.bulkGet(ids.slice(i, i + 200));
      for (const r of recs) if (r) this.plain.set(r.id, plainText(r.body));
      await tick();
    }
    for (const e of await this.db.extracted.toArray()) {
      if (!e.text) continue;
      const list = this.files.get(e.pageId) ?? [];
      list.push({ name: e.name, text: e.text });
      this.files.set(e.pageId, list);
    }
    this.dirtyBodies.clear();
    this.dirtyFiles.clear();
    await this.refresh();
  }

  /** Compare every page with what the index holds and bring just the differences up to date. */
  private async refresh(): Promise<void> {
    if (this.stopped) return;
    const nodes: NodeRec[] = await this.db.nodes.toArray();

    const bodyIds = [...this.dirtyBodies];
    this.dirtyBodies.clear();
    if (bodyIds.length) {
      const recs = await this.db.bodies.bulkGet(bodyIds);
      bodyIds.forEach((id, i) => (recs[i] ? this.plain.set(id, plainText(recs[i]!.body)) : this.plain.delete(id)));
    }
    const pageIds = [...this.dirtyFiles];
    this.dirtyFiles.clear();
    for (const pid of pageIds) {
      const rows = (await this.db.extracted.where('pageId').equals(pid).toArray()).filter((e) => e.text);
      if (rows.length) this.files.set(pid, rows.map((e) => ({ name: e.name, text: e.text })));
      else this.files.delete(pid);
    }

    const ix = indexNodes(nodes, this.rootId);
    const forced = new Set(bodyIds);
    const seen = new Set<string>();
    const todo: Array<{ doc: SearchDoc; sig: string }> = [];
    for (const n of nodes) {
      if (n.kind !== 'page') continue;
      const doc = docForPage(ix, n, this.plain.get(n.id) ?? '', (n.meta?.id && this.files.get(n.meta.id)) || []);
      if (!doc) continue;
      seen.add(doc.id);
      const sig = [doc.title, doc.where, doc.tags.join(','), doc.modified, n.remoteVersion, n.loaded ? 1 : 0, doc.attachments.map((a) => `${a.name}:${a.text.length}`).join(',')].join('\u0001');
      if (forced.has(n.id) || this.sigs.get(doc.id) !== sig) todo.push({ doc, sig });
      else if (!this.index.has(doc.id)) this.index.adopt(doc); // unchanged since the saved index
    }

    let changed = false;
    for (const id of [...this.sigs.keys()]) {
      if (seen.has(id)) continue;
      this.index.remove(id);
      this.sigs.delete(id);
      changed = true;
    }

    this.status = { ...this.status, total: seen.size, indexed: seen.size - todo.length };
    if (changed) this.notify();
    const chunk = this.opts.chunk ?? 40;
    for (let i = 0; i < todo.length && !this.stopped; i += chunk) {
      for (const { doc, sig } of todo.slice(i, i + chunk)) {
        this.index.upsert(doc);
        this.sigs.set(doc.id, sig);
      }
      changed = true;
      this.status = { ...this.status, indexed: Math.min(seen.size, seen.size - todo.length + i + chunk) };
      this.notify();
      await tick();
    }
    this.status = { ready: !this.stopped, total: seen.size, indexed: this.index.size };
    this.notify();
    if (changed) {
      this.unsaved = true;
      this.scheduleSave();
    }
  }
}
