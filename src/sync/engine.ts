import {
  AuthError,
  DriveError,
  FOLDER_MIME,
  type DriveApi,
  type DriveChange,
  type DriveFile,
} from '../drive/client';
import { isLocalId, localId, ulid } from '../lib/id';
import { ATTACHMENTS_DIR } from '../model/attachments';
import { APP_DIR, TRASH_DIR, trashProps } from '../model/bin';
import { merge3, mergeMeta, same } from './merge';
import { parseBoxes, splitBlocks } from '../model/canvas';
import { fileNameFromTitle, isPageFile, parsePage, serializePage, stripExt, uniqueName, type PageMeta } from '../model/page';
import { META_DIR, metaFileName, metaFolderOf, parseSidecar, serializeSidecar, SIDECAR_NAMES, splitRole } from '../model/sidecar';
import type { BodyRec, JNoteDB, NodeRec } from '../store/db';
import { friendlyError } from '../model/friendly';

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'offline' | 'auth' | 'error';
  /** Local changes not yet in Drive. */
  pending: number;
  /** Pages still being downloaded. */
  loading: number;
  lastSync?: number;
  message?: string;
  /** Things the user should know about (e.g. a conflict copy was made). */
  notices: string[];
  /** The most recent problem (kept after it clears, for the sync panel). */
  lastError?: { message: string; technical: string; at: number };
  /** Recent sync events, newest last (at most 30), for the sync panel. */
  log: SyncLogEntry[];
}

export interface SyncLogEntry { at: number; text: string; kind: 'ok' | 'info' | 'warn' | 'error' }

const JSON_MIME = 'application/json';

export function isNetworkError(e: unknown): boolean {
  return e instanceof TypeError || (e instanceof DriveError && (e.status === 0 || e.status === 429 || e.status >= 500));
}
export function isAuthError(e: unknown): boolean {
  return e instanceof AuthError || (e instanceof DriveError && e.status === 401);
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
    }),
  );
}

export class SyncEngine {
  status: SyncStatus = { state: 'idle', pending: 0, loading: 0, notices: [], log: [] };
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private hydrating: Promise<void> | null = null;
  private waiting: Promise<void> | null = null;
  private stopFns: Array<() => void> = [];

  constructor(
    readonly db: JNoteDB,
    private readonly drive: DriveApi,
    readonly rootId: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- status ---------------------------------------------------------------------------

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private set(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((l) => l());
  }
  dismissNotices(): void {
    this.set({ notices: [] });
  }
  private notice(text: string): void {
    this.set({ notices: [...this.status.notices, text] });
    this.record(text, 'warn');
  }
  /** Add to the activity log; a repeat of the latest line just updates its time. */
  private record(text: string, kind: SyncLogEntry['kind']): void {
    const log = this.status.log;
    const last = log[log.length - 1];
    const next = last && last.text === text ? [...log.slice(0, -1), { ...last, at: Date.now() }] : [...log, { at: Date.now(), text, kind }];
    this.set({ log: next.slice(-30) });
  }
  async refreshPending(): Promise<void> {
    const nodes = await this.db.nodes.toArray();
    const blobs = await this.db.blobs.where('dirty').equals(1).count();
    this.set({ pending: nodes.filter((n) => n.dirty || n.sidecarDirty).length + blobs });
  }

  // ---- lifecycle ------------------------------------------------------------------------

  /** Begin background syncing: now, every 8s while visible, when the tab regains focus, and when back online. */
  start(): void {
    const kick = () => void this.sync();
    const onVisible = () => document.visibilityState === 'visible' && kick();
    // Poll the (cheap) changes feed often while the tab is in front, so edits from another device appear within seconds.
    const timer = setInterval(() => document.visibilityState === 'visible' && kick(), 8_000);
    window.addEventListener('online', kick);
    window.addEventListener('focus', kick);
    document.addEventListener('visibilitychange', onVisible);
    this.stopFns.push(
      () => clearInterval(timer),
      () => window.removeEventListener('online', kick),
      () => window.removeEventListener('focus', kick),
      () => document.removeEventListener('visibilitychange', onVisible),
    );
    kick();
  }
  stop(): void {
    this.stopFns.forEach((f) => f());
    this.stopFns = [];
    clearTimeout(this.pushTimer);
  }

  /** Call after a local edit: syncs shortly after the user pauses. */
  schedulePush(delayMs = 700): void {
    void this.refreshPending();
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.sync(), delayMs);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** One full cycle: pull changes from Drive, push local changes, then download any pages still missing. */
  sync(): Promise<void> {
    // Many triggers (timer, focus, edits) can fire together: one waiting cycle covers them all.
    if (this.waiting) return this.waiting;
    const run = this.enqueue(async () => {
      this.waiting = null;
      const prior = this.status.state;
      this.set({ state: 'syncing' });
      try {
        const before = this.status.pending;
        await this.pull();
        await this.push();
        this.set({ state: 'idle', lastSync: Date.now(), message: undefined });
        if (before > 0) this.record(`Uploaded ${before} change${before === 1 ? '' : 's'} to Drive`, 'ok');
        else if (prior !== 'idle' || this.status.log.length === 0) this.record('In step with Google Drive', 'ok');
      } catch (e) {
        this.handleError(e);
      } finally {
        await this.refreshPending();
      }
      void this.hydrate();
    });
    this.waiting = run;
    return run;
  }

  private handleError(e: unknown): void {
    const technical = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    if (isAuthError(e)) {
      this.set({ state: 'auth', message: 'Sign in again to keep syncing' });
      this.record('Google asked to sign in again', 'warn');
    } else if (isNetworkError(e)) {
      this.set({ state: 'offline', message: 'Offline: changes are saved on this device' });
      this.record("Couldn't reach Google Drive (offline)", 'info');
    } else {
      const message = friendlyError(e);
      this.set({ state: 'error', message, lastError: { message, technical, at: Date.now() } });
      this.record(message, 'error');
    }
  }

  // ---- pull -----------------------------------------------------------------------------

  private async pull(): Promise<void> {
    await this.metaDirId(); // changes to folder details arrive in .jnote/folders
    const saved = await this.db.getKv<string>('changesToken');
    if (!saved) return this.fullCrawl();

    const changes: DriveChange[] = [];
    let pageToken = saved;
    let next: string | undefined;
    for (;;) {
      const r = await this.drive.listChanges(pageToken);
      changes.push(...r.changes);
      if (r.nextPageToken) pageToken = r.nextPageToken;
      else {
        next = r.newStartPageToken;
        break;
      }
    }
    await this.applyChanges(changes);
    if (next) await this.db.setKv('changesToken', next);
  }

  /** Read the whole JNote folder tree. Used on first run and by "resync". */
  async fullCrawl(): Promise<void> {
    const startToken = await this.drive.getStartPageToken(); // taken first so nothing is missed while crawling
    const seen = new Set<string>();
    await this.crawl([this.rootId], seen);
    for (const n of await this.db.nodes.toArray()) {
      if (!seen.has(n.id) && !isLocalId(n.id) && !n.dirty) await this.db.removeSubtree(n.id);
    }
    await this.db.setKv('changesToken', startToken);
  }

  private async crawl(start: string[], seen: Set<string>): Promise<void> {
    const legacy: Array<{ f: DriveFile; folderId: string }> = [];
    const folders = new Set<string>();
    let level = start;
    while (level.length) {
      const nextLevel: string[] = [];
      await pool(level, 4, async (folderId) => {
        for (const f of await this.drive.listChildren(folderId)) {
          if (f.mimeType === FOLDER_MIME) {
            if (f.name === ATTACHMENTS_DIR || (folderId === this.rootId && f.name === APP_DIR)) continue; // attachment files are fetched on demand, not shown as a section
            seen.add(f.id);
            folders.add(f.id);
            await this.upsertFolder(f);
            nextLevel.push(f.id);
          } else if (SIDECAR_NAMES[f.name] && folderId !== this.rootId) {
            legacy.push({ f, folderId }); // applied after the .jnote/folders copies, which win
          } else if (isPageFile(f.name) && folderId !== this.rootId) {
            seen.add(f.id);
            await this.upsertPage(f);
          }
        }
      });
      level = nextLevel;
    }
    for (const id of start) if (id !== this.rootId) folders.add(id);
    // Folder details (colour, order) live in .jnote/folders: one listing covers every folder found.
    const dir = await this.metaDirId();
    for (const f of await this.drive.listChildren(dir)) {
      const id = metaFolderOf(f.name);
      if (id && folders.has(id)) await this.applySidecarFile(f, id, false);
    }
    for (const { f, folderId } of legacy) await this.applySidecarFile(f, folderId, true);
  }

  private async applyChanges(all: DriveChange[]): Promise<void> {
    const latest = new Map<string, DriveChange>();
    for (const c of all) latest.set(c.fileId, c); // later entries supersede earlier ones
    let remaining = [...latest.values()];
    const newFolders: string[] = [];

    // A child can arrive before its parent folder in the same batch, so repeat until nothing more applies.
    for (;;) {
      const stuck: DriveChange[] = [];
      for (const c of remaining) {
        if (!(await this.applyChange(c, newFolders))) stuck.push(c);
      }
      if (stuck.length === remaining.length) break;
      remaining = stuck;
    }
    // Folders that appeared (e.g. moved in from elsewhere in Drive) may hold files we got no change for.
    if (newFolders.length) await this.crawl(newFolders, new Set());
  }

  /** Returns false if the change refers to a parent we do not know yet (retry later). */
  private async applyChange(c: DriveChange, newFolders: string[]): Promise<boolean> {
    const f = c.file;
    if (c.removed || !f || f.trashed) {
      await this.applyRemoval(c.fileId);
      return true;
    }
    const parentId = f.parents?.[0];
    if (parentId && parentId === this.metaDir) {
      const id = metaFolderOf(f.name);
      return !id || f.mimeType === FOLDER_MIME || (await this.applySidecarFile(f, id, false)) !== 'unknown';
    }
    const parent = parentId ? await this.db.nodes.get(parentId) : undefined;
    const inTree = parentId === this.rootId || (!!parent && parent.dirty !== 'trash');
    if (!inTree) {
      if (await this.db.nodes.get(f.id)) {
        await this.applyRemoval(f.id); // moved out of JNote
        return true;
      }
      return false;
    }
    if (f.mimeType === FOLDER_MIME) {
      if (f.name === ATTACHMENTS_DIR || (parentId === this.rootId && f.name === APP_DIR)) return true;
      const isNew = !(await this.db.nodes.get(f.id));
      await this.upsertFolder(f);
      if (isNew) newFolders.push(f.id);
    } else if (SIDECAR_NAMES[f.name]) {
      if (parentId !== this.rootId) await this.applySidecarFile(f, parentId!, true);
    } else if (isPageFile(f.name) && parentId !== this.rootId) {
      await this.upsertPage(f);
    }
    return true;
  }

  private async applyRemoval(id: string): Promise<void> {
    const node = await this.db.nodes.get(id);
    if (node) {
      if (node.kind === 'page' && node.dirty === 'update') {
        // Deleted elsewhere but edited here: keep our version by re-creating it.
        await this.db.replaceId(id, localId(), { dirty: 'create', remoteVersion: undefined, remoteName: undefined });
        this.notice(`"${node.meta?.title ?? node.name}" was deleted elsewhere, but you had edited it. It has been restored.`);
      } else {
        await this.db.removeSubtree(id);
      }
    }
    await this.db.nodes
      .filter((n) => n.sidecarFileId === id)
      .modify({ sidecarFileId: undefined, sidecarVersion: undefined, sidecar: undefined });
  }

  private async upsertFolder(f: DriveFile): Promise<void> {
    const existing = await this.db.nodes.get(f.id);
    const parentId = f.parents?.[0] ?? this.rootId;
    if (!existing) {
      await this.db.nodes.put({ id: f.id, kind: 'folder', parentId, name: f.name, remoteVersion: f.version, remoteName: f.name });
      return;
    }
    if (existing.dirty) return; // local rename/delete pending wins
    await this.db.nodes.put({ ...existing, parentId, name: f.name, remoteVersion: f.version, remoteName: f.name });
  }

  private async upsertPage(f: DriveFile): Promise<void> {
    const existing = await this.db.nodes.get(f.id);
    const parentId = f.parents?.[0] ?? '';
    const name = stripExt(f.name);
    if (!existing) {
      await this.db.nodes.put({
        id: f.id, kind: 'page', parentId, name, meta: { title: name },
        loaded: false, remoteVersion: f.version, remoteName: name, remoteParentId: parentId,
      });
      return;
    }
    if (existing.remoteVersion === f.version) return; // our own change coming back
    if (existing.dirty === 'trash') return;
    if (existing.dirty === 'update') {
      if (!(await this.tryMerge(existing, f))) await this.conflictCopy(existing, f);
      return;
    }
    await this.db.nodes.put({ ...existing, parentId, name, remoteVersion: f.version, remoteName: name, remoteParentId: parentId, loaded: false });
  }

  /**
   * Both sides changed the page. If they changed different parts, combine them (the merged page is then uploaded as our next edit).
   * Returns false when the same lines clash or there is no common starting text, so the caller keeps both versions instead.
   */
  private async tryMerge(existing: NodeRec, remote: DriveFile): Promise<boolean> {
    const ours = await this.db.bodies.get(existing.id);
    if (!ours || ours.base === undefined) return false;
    let theirs;
    try {
      theirs = parsePage(await this.drive.downloadText(remote.id));
    } catch {
      return false;
    }
    let ok = false;
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const cur = await this.db.nodes.get(existing.id);
      const now = await this.db.bodies.get(existing.id);
      if (!cur || !now || now.base === undefined) return;
      const body = merge3(now.base, now.body, theirs.body);
      if (body === null) return;
      const theirName = stripExt(remote.name);
      const theirParent = remote.parents?.[0] ?? cur.remoteParentId ?? cur.parentId;
      const details = combineDetails(cur, now.baseMeta, theirs.meta, theirName, body);
      if (!details) return;
      // A rename or move made only on the other device is kept; one made here is pushed after the merge.
      const renamedHere = cur.name !== cur.remoteName;
      const movedHere = !!cur.remoteParentId && cur.parentId !== cur.remoteParentId;
      await this.db.bodies.put({ id: cur.id, body, rev: now.rev + 1, base: theirs.body, baseMeta: theirs.meta });
      await this.db.nodes.put({
        ...cur, meta: details, name: renamedHere ? cur.name : theirName, parentId: movedHere ? cur.parentId : theirParent,
        remoteVersion: remote.version, remoteName: theirName, remoteParentId: theirParent, dirty: 'update', loaded: true,
      });
      ok = true;
    });
    if (ok) this.notice(`"${existing.meta?.title ?? existing.name}" was edited here and elsewhere. The two sets of changes were combined.`);
    return ok;
  }

  /**
   * Drive has no "only if unchanged" upload, so a plain edit could land on top of a save another device made a moment
   * earlier (after our pull). Drive's version number gives it away: it jumped by more than one upload does. Then the
   * revision just before ours is read, and if it is not what we last knew, that other save is merged back in (or kept as
   * a "(conflict …)" page when it clashes), instead of being lost without a word.
   */
  private async checkOverwrite(id: string, before: BodyRec, uploaded: string, jump: number): Promise<void> {
    if (before.base === undefined || !Number.isFinite(jump)) return;
    const usual = (await this.db.getKv<number>('uploadVersionStep')) ?? 1;
    if (jump <= usual) return;
    let prev, mine;
    try {
      const revs = await this.drive.listRevisions(id);
      if (revs.length < 2) return;
      mine = await this.drive.downloadRevisionText(id, revs[0].id);
      if (mine !== uploaded) return; // the history is not what we expect (ours not newest): don't guess
      prev = parsePage(await this.drive.downloadRevisionText(id, revs[1].id));
    } catch (e) {
      if (isAuthError(e) || isNetworkError(e)) throw e;
      return;
    }
    const metaKnown = !before.baseMeta || same(prev.meta, before.baseMeta);
    if (prev.body === before.base && metaKnown) {
      // Nothing was overwritten: Drive just counts an upload as more than one step. Remember, to skip this check next time.
      // Learned once (the first clean jump), so a real overwrite, which adds at least one more step, is still caught.
      if ((await this.db.getKv<number>('uploadVersionStep')) === undefined) await this.db.setKv('uploadVersionStep', jump);
      return;
    }
    const uploadedBody = parsePage(uploaded).body;
    let merged = false;
    let node: NodeRec | undefined;
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const cur = await this.db.nodes.get(id);
      const now = await this.db.bodies.get(id);
      if (!cur || !now) return;
      node = cur;
      const body = merge3(before.base!, now.body, prev.body);
      const details = body === null ? null : combineDetails(cur, before.baseMeta, prev.meta, cur.name, body);
      if (body === null || !details) return;
      await this.db.bodies.put({ ...now, body, rev: now.body === body ? now.rev : now.rev + 1, base: uploadedBody, baseMeta: now.baseMeta });
      await this.db.nodes.put({ ...cur, meta: details, dirty: 'update' });
      merged = true;
    });
    if (!node) return;
    const title = node.meta?.title ?? node.name;
    if (merged) {
      this.notice(`"${title}" was saved on another device at the same moment. The two sets of changes were combined.`);
      this.schedulePush(0);
    } else {
      // Ours is in Drive now; the other device's version is kept beside it.
      const copy = await this.saveCopy(node, prev.meta, prev.body);
      this.notice(`"${title}" was saved on another device at the same moment, changing the same lines. That version was saved as "${copy}".`);
    }
  }

  /** A new "<title> (conflict date)" page beside `existing`, holding the given details and text. Returns its title. */
  private async saveCopy(existing: NodeRec, meta: PageMeta, body: string): Promise<string> {
    const title = `${existing.meta?.title ?? existing.name} (conflict ${this.now().toISOString().slice(0, 10)})`;
    const siblings = await this.db.nodes.where('parentId').equals(existing.parentId).toArray();
    const name = uniqueName(fileNameFromTitle(title), siblings.map((s) => s.name));
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const id = localId();
      await this.db.nodes.put({ id, kind: 'page', parentId: existing.parentId, name, meta: { ...meta, id: ulid(), title }, loaded: true, dirty: 'create' });
      await this.db.bodies.put({ id, body, rev: 1 });
    });
    return title;
  }

  /** Both sides changed the same lines: keep Drive's version in place and save ours as a separate "(conflict …)" page. */
  private async conflictCopy(existing: NodeRec, remote: DriveFile): Promise<void> {
    const body = await this.db.bodies.get(existing.id);
    const title = `${existing.meta?.title ?? existing.name} (conflict ${this.now().toISOString().slice(0, 10)})`;
    const siblings = await this.db.nodes.where('parentId').equals(existing.parentId).toArray();
    const name = uniqueName(fileNameFromTitle(title), siblings.map((s) => s.name));
    const copy: NodeRec = {
      id: localId(), kind: 'page', parentId: existing.parentId, name,
      meta: { ...existing.meta, id: ulid(), title }, loaded: true, dirty: 'create',
    };
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      await this.db.nodes.put(copy);
      await this.db.bodies.put({ id: copy.id, body: body?.body ?? '', rev: 1 });
      await this.db.nodes.put({
        // Drive's version wins everywhere, including which section it lives in (ours moved with the copy).
        ...existing, parentId: remote.parents?.[0] ?? existing.parentId,
        name: stripExt(remote.name), remoteVersion: remote.version, remoteName: stripExt(remote.name),
        remoteParentId: remote.parents?.[0] ?? existing.parentId, dirty: undefined, loaded: false,
      });
    });
    this.notice(`"${existing.meta?.title ?? existing.name}" was edited here and elsewhere. Your version was saved as "${title}".`);
  }

  /**
   * A folder's details arrived: from `.jnote/folders/<id>.json`, or (legacy) an old _section.json etc. inside the folder.
   * Once a folder's details live in .jnote/folders, a legacy file is only noted for removal (older app versions may still write one).
   */
  private async applySidecarFile(f: DriveFile, folderId: string, legacy: boolean): Promise<'unknown' | 'done'> {
    const folder = await this.db.nodes.get(folderId);
    if (!folder || folder.kind !== 'folder') return 'unknown';
    if (legacy) {
      if (folder.sidecarHome === 'meta' || folder.sidecarDirty) {
        if (folder.legacySidecarId !== f.id) await this.db.nodes.put({ ...folder, legacySidecarId: f.id });
        return 'done';
      }
      const sidecar = parseSidecar(await this.drive.downloadText(f.id));
      const role = SIDECAR_NAMES[f.name];
      await this.db.nodes.put({
        ...folder, sidecar, legacySidecarId: f.id, sidecarDirty: true, // to be moved into .jnote/folders on the next push
        role: folder.parentId === this.rootId ? folder.role : role,
      });
      return 'done';
    }
    if (folder.sidecarFileId === f.id && folder.sidecarVersion === f.version) return 'done';
    if (folder.sidecarDirty) return 'done'; // local ordering change pending wins
    const { sidecar, role } = splitRole(parseSidecar(await this.drive.downloadText(f.id)));
    await this.db.nodes.put({
      ...folder, sidecar, sidecarFileId: f.id, sidecarVersion: f.version, sidecarHome: 'meta',
      role: folder.parentId === this.rootId ? folder.role : role ?? folder.role,
    });
    return 'done';
  }

  /** `.jnote/folders` in Drive (every folder's colour and order), created if needed. */
  private metaDir?: string;
  async metaDirId(): Promise<string> {
    if (this.metaDir) return this.metaDir;
    const cached = await this.db.getKv<string>('metaDirId');
    if (cached) return (this.metaDir = cached);
    const dot = (await this.drive.findFolder(this.rootId, APP_DIR)) ?? (await this.drive.createFolder(this.rootId, APP_DIR));
    const dir = (await this.drive.findFolder(dot.id, META_DIR)) ?? (await this.drive.createFolder(dot.id, META_DIR));
    await this.db.setKv('metaDirId', dir.id);
    return (this.metaDir = dir.id);
  }
  private async forgetMetaDir(): Promise<void> {
    this.metaDir = undefined;
    await this.db.setKv('metaDirId', undefined);
  }

  // ---- download page bodies -------------------------------------------------------------

  /** Download every page whose text we do not have yet. Runs in the background; resolves when finished. */
  hydrate(): Promise<void> {
    if (!this.hydrating) {
      this.hydrating = this.runHydrate().finally(() => {
        this.hydrating = null;
        this.set({ loading: 0 });
      });
    }
    return this.hydrating;
  }

  private async runHydrate(): Promise<void> {
    try {
      const todo = await this.db.nodes.filter((n) => n.kind === 'page' && n.loaded === false && n.dirty !== 'trash').primaryKeys();
      this.set({ loading: todo.length });
      let left = todo.length;
      await pool(todo, 6, async (id) => {
        try {
          await this.loadPage(id);
        } finally {
          this.set({ loading: --left });
        }
      });
    } catch (e) {
      if (isNetworkError(e)) this.set({ state: 'offline', message: 'Offline: changes are saved on this device' });
      else if (isAuthError(e)) this.handleError(e);
    }
  }

  /** Make sure one page's text is on this device (used when the user opens it). */
  async ensureLoaded(id: string): Promise<void> {
    await this.loadPage(id);
  }

  private async loadPage(id: string): Promise<void> {
    const node = await this.db.nodes.get(id);
    if (!node || node.loaded || isLocalId(id) || node.dirty) return;
    const parsed = parsePage(await this.drive.downloadText(id));
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const cur = await this.db.nodes.get(id);
      if (!cur || cur.loaded || cur.dirty) return;
      const meta = { ...parsed.meta };
      const needsId = !meta.id;
      if (needsId) meta.id = ulid(); // pages written by other tools get a stable id, written back on next sync
      if (!meta.title) meta.title = stripExt(cur.name);
      const old = await this.db.bodies.get(id);
      await this.db.bodies.put({ id, body: parsed.body, rev: (old?.rev ?? 0) + 1, base: parsed.body, baseMeta: parsed.meta });
      await this.db.nodes.put({ ...cur, meta, loaded: true, dirty: needsId ? 'update' : undefined });
    });
    await this.refreshPending();
    if ((await this.db.nodes.get(id))?.dirty === 'update') this.schedulePush(500); // write the new id back promptly
  }

  /** Download a page we only know by name, keeping the local changes made to its details (title, pin) meanwhile. */
  private async adoptRemoteText(n: NodeRec): Promise<NodeRec | undefined> {
    let parsed;
    try {
      parsed = parsePage(await this.drive.downloadText(n.id));
    } catch (e) {
      if (e instanceof DriveError && e.status === 404) return n; // gone from Drive: the normal path recreates it
      throw e;
    }
    let out: NodeRec | undefined;
    await this.db.transaction('rw', this.db.nodes, this.db.bodies, async () => {
      const cur = await this.db.nodes.get(n.id);
      if (!cur) return;
      const meta = { ...parsed.meta, ...cur.meta };
      if (parsed.meta.id) meta.id = parsed.meta.id;
      // The listing only knew the file name; keep the page's real title unless it was renamed here.
      if (parsed.meta.title && cur.meta?.title === cur.remoteName) meta.title = parsed.meta.title;
      if (!meta.id) meta.id = ulid();
      await this.db.bodies.put({ id: n.id, body: parsed.body, rev: 1, base: parsed.body, baseMeta: parsed.meta });
      out = { ...cur, meta, loaded: true };
      await this.db.nodes.put(out);
    });
    return out;
  }

  // ---- push -----------------------------------------------------------------------------

  private async push(): Promise<void> {
    await this.pushFolders();
    await this.pushSidecars();
    await this.pushPageUpdates();
    await this.pushPageCreates();
    await this.pushBlobs();
    await this.pushTrash();
  }

  private async pushFolders(): Promise<void> {
    for (;;) {
      const ready = await this.db.nodes
        .filter((n) => n.kind === 'folder' && n.dirty === 'create' && !isLocalId(n.parentId))
        .toArray();
      if (!ready.length) break;
      for (const n of ready) {
        const f = await this.drive.createFolder(n.parentId, n.name);
        await this.db.replaceId(n.id, f.id, { dirty: undefined, remoteVersion: f.version, remoteName: n.name });
      }
    }
    const renamed = await this.db.nodes.filter((n) => n.kind === 'folder' && n.dirty === 'update').toArray();
    for (const n of renamed) {
      if (isLocalId(n.parentId)) continue; // its new parent is not in Drive yet; next round
      let f = await this.drive.getFile(n.id);
      const from = f.parents?.[0];
      if (from && from !== n.parentId) f = await this.drive.move(n.id, from, n.parentId);
      if (f.name !== n.name) f = await this.drive.rename(n.id, n.name);
      const cur = await this.db.nodes.get(n.id);
      if (cur) await this.db.nodes.put({ ...cur, dirty: cur.name === n.name && cur.parentId === n.parentId ? undefined : 'update', remoteVersion: f.version, remoteName: n.name });
    }
  }

  private async pushSidecars(): Promise<void> {
    // Folders whose details still sit in an old in-folder file: copy them to .jnote/folders, then remove the old file.
    await this.db.nodes
      .filter((n) => n.kind === 'folder' && !!n.sidecarFileId && n.sidecarHome !== 'meta')
      .modify((n) => {
        n.legacySidecarId = n.legacySidecarId ?? n.sidecarFileId;
        n.sidecarFileId = undefined;
        n.sidecarVersion = undefined;
        n.sidecarDirty = true;
      });
    const todo = await this.db.nodes
      .filter((n) => n.kind === 'folder' && !!n.sidecarDirty && !isLocalId(n.id) && n.dirty !== 'trash')
      .toArray();
    let existing: Map<string, DriveFile> | undefined; // what is already in .jnote/folders (another device may have moved it first)
    for (const n of todo) {
      const role = n.parentId === this.rootId ? 'notebook' : n.role === 'group' ? 'group' : 'section';
      const content = serializeSidecar({ role, ...(n.sidecar ?? {}) });
      let f: DriveFile;
      try {
        const dir = await this.metaDirId();
        let id = n.sidecarFileId;
        if (!id) {
          existing ??= new Map((await this.drive.listChildren(dir)).map((x) => [x.name, x]));
          id = existing.get(metaFileName(n.id))?.id;
        }
        f = id ? await this.drive.updateTextFile(id, content, JSON_MIME) : await this.drive.createTextFile(dir, metaFileName(n.id), content, JSON_MIME);
      } catch (e) {
        if (e instanceof DriveError && e.status === 404) {
          // The file or .jnote/folders was removed in Drive: start again next time.
          await this.forgetMetaDir();
          await this.db.nodes.update(n.id, { sidecarFileId: undefined, sidecarVersion: undefined });
          existing = undefined;
          continue;
        }
        throw e;
      }
      const cur = await this.db.nodes.get(n.id);
      if (!cur) continue;
      const unchanged = JSON.stringify(cur.sidecar) === JSON.stringify(n.sidecar);
      await this.db.nodes.put({ ...cur, sidecarFileId: f.id, sidecarVersion: f.version, sidecarHome: 'meta', sidecarDirty: unchanged ? false : true });
    }
    // Old in-folder files whose content is now safely in .jnote/folders.
    const old = await this.db.nodes.filter((n) => n.kind === 'folder' && !!n.legacySidecarId && n.sidecarHome === 'meta' && !n.sidecarDirty).toArray();
    for (const n of old) {
      try {
        await this.drive.trash(n.legacySidecarId!);
      } catch (e) {
        if (!(e instanceof DriveError && e.status === 404)) throw e;
      }
      await this.db.nodes.update(n.id, { legacySidecarId: undefined });
    }
  }

  private async pushPageUpdates(): Promise<void> {
    const todo = await this.db.nodes.filter((n) => n.kind === 'page' && n.dirty === 'update' && !isLocalId(n.parentId)).toArray();
    await pool(todo, 4, (n) => this.pushOnePage(n));
  }

  private async pushOnePage(n: NodeRec): Promise<void> {
    // Renamed, pinned or moved before its text was ever downloaded: fetch the text first, or the upload would wipe it.
    if (n.loaded === false && !(await this.db.bodies.get(n.id))) {
      const fetched = await this.adoptRemoteText(n);
      if (!fetched) return;
      n = fetched;
    }
    const body = (await this.db.bodies.get(n.id))?.body ?? '';
    const content = serializePage(n.meta ?? {}, body);
    const recreate = () => this.db.replaceId(n.id, localId(), { dirty: 'create', remoteVersion: undefined, remoteName: undefined, remoteParentId: undefined });

    // Plain edit (same folder, same name): sync() has just pulled, so Drive's version is known to match and a
    // single upload is enough. Anything else (a move or rename, or a page from an older database) checks first.
    // `loaded === false` on an edited page means Drive has a newer version we never showed (it arrived while the
    // editor still held unsaved typing): never upload blindly over it, check and merge instead.
    const plain = n.loaded !== false && !!n.remoteParentId && n.remoteParentId === n.parentId && n.name === n.remoteName;
    let from = n.remoteParentId;
    let f: DriveFile;
    const before = plain ? await this.db.bodies.get(n.id) : undefined;
    if (plain) {
      try {
        f = await this.drive.updateTextFile(n.id, content);
      } catch (e) {
        if (e instanceof DriveError && e.status === 404) return void (await recreate());
        throw e;
      }
    } else {
      let remote: DriveFile | undefined;
      try {
        remote = await this.drive.getFile(n.id);
      } catch (e) {
        if (!(e instanceof DriveError && e.status === 404)) throw e;
      }
      if (!remote || remote.trashed) return void (await recreate());
      const unseen = n.loaded === false && (await this.db.bodies.get(n.id))?.base !== undefined;
      if (remote.version !== n.remoteVersion || unseen) return void ((await this.tryMerge(n, remote)) || (await this.conflictCopy(n, remote)));
      from = remote.parents?.[0];
      f = await this.drive.updateTextFile(n.id, content);
      if (from && from !== n.parentId) {
        f = await this.drive.move(n.id, from, n.parentId);
        await this.moveAttachments(n.meta?.id, from, n.parentId);
      }
      if (n.name !== n.remoteName) f = await this.drive.rename(n.id, `${n.name}.md`);
    }

    const cur = await this.db.nodes.get(n.id);
    if (!cur) return;
    const curBody = (await this.db.bodies.get(n.id))?.body ?? '';
    const edited = cur.meta?.modified !== n.meta?.modified || cur.name !== n.name || curBody !== body;
    await this.db.nodes.put({ ...cur, remoteVersion: f.version, remoteName: n.name, remoteParentId: n.parentId, dirty: edited ? 'update' : undefined });
    await this.db.bodies.update(n.id, { base: body, baseMeta: n.meta });
    if (plain && before) await this.checkOverwrite(n.id, before, content, Number(f.version) - Number(n.remoteVersion));
  }

  /** A moved page takes its `_attachments/<page id>` folder along to the new section. */
  private async moveAttachments(pageMetaId: string | undefined, fromId: string, toId: string): Promise<void> {
    if (!pageMetaId) return;
    const oldDir = await this.drive.findFolder(fromId, ATTACHMENTS_DIR);
    const pageDir = oldDir && (await this.drive.findFolder(oldDir.id, pageMetaId));
    if (!oldDir || !pageDir) return;
    const newDir = (await this.drive.findFolder(toId, ATTACHMENTS_DIR)) ?? (await this.drive.createFolder(toId, ATTACHMENTS_DIR));
    await this.drive.move(pageDir.id, oldDir.id, newDir.id);
  }

  private async pushPageCreates(): Promise<void> {
    const todo = await this.db.nodes
      .filter((n) => n.kind === 'page' && n.dirty === 'create' && !isLocalId(n.parentId))
      .toArray();
    await pool(todo, 4, async (n) => {
      const body = (await this.db.bodies.get(n.id))?.body ?? '';
      const f = await this.drive.createTextFile(n.parentId, `${n.name}.md`, serializePage(n.meta ?? {}, body));
      await this.db.replaceId(n.id, f.id, { dirty: undefined, remoteVersion: f.version, remoteName: n.name, remoteParentId: n.parentId });
      await this.db.bodies.update(f.id, { base: body, baseMeta: n.meta });
      // The user may have kept typing while the upload was in flight: if so, that text still has to be sent.
      const cur = await this.db.nodes.get(f.id);
      const curBody = (await this.db.bodies.get(f.id))?.body ?? '';
      if (cur && (cur.meta?.modified !== n.meta?.modified || cur.name !== n.name || curBody !== body)) {
        await this.db.nodes.put({ ...cur, dirty: 'update' });
      }
    });
  }

  /** Upload attachment files: <section>/_attachments/<page id>/<file>. */
  private async pushBlobs(): Promise<void> {
    const dirty = await this.db.blobs.where('dirty').equals(1).toArray();
    if (!dirty.length) return;
    const pageById = new Map<string, NodeRec>();
    for (const n of await this.db.nodes.where('kind').equals('page').toArray()) if (n.meta?.id) pageById.set(n.meta.id, n);

    const byPage = new Map<string, typeof dirty>();
    for (const b of dirty) byPage.set(b.pageId, [...(byPage.get(b.pageId) ?? []), b]);

    // Make each section's _attachments folder first (one at a time, so two pages never create it twice).
    const attachmentsDir = new Map<string, string>();
    for (const pageId of byPage.keys()) {
      const page = pageById.get(pageId);
      if (!page || page.dirty === 'trash' || isLocalId(page.parentId) || attachmentsDir.has(page.parentId)) continue;
      const dir = (await this.drive.findFolder(page.parentId, ATTACHMENTS_DIR)) ?? (await this.drive.createFolder(page.parentId, ATTACHMENTS_DIR));
      attachmentsDir.set(page.parentId, dir.id);
    }

    await pool([...byPage.entries()], 4, async ([pageId, blobs]) => {
      const page = pageById.get(pageId);
      const parent = page && attachmentsDir.get(page.parentId);
      if (!page || !parent) return; // page gone or not in Drive yet: try again next sync
      const pageDir = (await this.drive.findFolder(parent, pageId)) ?? (await this.drive.createFolder(parent, pageId));
      for (const b of blobs) {
        const f = await this.drive.createBinaryFile(pageDir.id, b.name, b.blob, b.mime);
        await this.db.blobs.where('id').equals(b.id).modify((rec) => {
          rec.driveId = f.id;
          delete rec.dirty;
        });
      }
    });
  }

  /** The `.jnote/trash` folder in Drive, created if needed. */
  async trashFolderId(): Promise<string> {
    const cached = await this.db.getKv<string>('trashFolderId');
    if (cached) return cached;
    const dot = (await this.drive.findFolder(this.rootId, APP_DIR)) ?? (await this.drive.createFolder(this.rootId, APP_DIR));
    const trash = (await this.drive.findFolder(dot.id, TRASH_DIR)) ?? (await this.drive.createFolder(dot.id, TRASH_DIR));
    await this.db.setKv('trashFolderId', trash.id);
    return trash.id;
  }

  private async pathNames(node: NodeRec): Promise<string> {
    const names: string[] = [];
    for (let cur = await this.db.nodes.get(node.parentId); cur && cur.id !== this.rootId; cur = await this.db.nodes.get(cur.parentId)) names.unshift(cur.name);
    return names.join(' / ');
  }

  /** Deleted items are moved into `.jnote/trash` (kept until someone empties it), not into Drive's 30-day bin. */
  private async pushTrash(): Promise<void> {
    const todo = await this.db.nodes.filter((n) => n.dirty === 'trash').toArray();
    for (const n of todo) {
      if (!isLocalId(n.id)) {
        const props = trashProps(n.kind, n.parentId, await this.pathNames(n), this.now());
        try {
          await this.drive.move(n.id, n.parentId, await this.trashFolderId(), props);
        } catch (e) {
          if (e instanceof DriveError && e.status === 404) {
            // Either the item is already gone, or our cached trash folder was deleted: forget it and check once more.
            await this.db.kv.delete('trashFolderId');
            try {
              await this.drive.move(n.id, n.parentId, await this.trashFolderId(), props);
            } catch (e2) {
              if (!(e2 instanceof DriveError && e2.status === 404)) throw e2;
            }
          } else throw e;
        }
      }
      await this.db.removeSubtree(n.id);
    }
  }
}

/**
 * The page details after a merge: each field changed on one side only is kept (see mergeMeta). When the other device
 * renamed the page and this one did not, its title comes along even if the old details are unknown. Null when the result
 * would not hang together (canvas layout changed on both sides, or box positions no longer match the text boxes).
 */
function combineDetails(cur: NodeRec, baseMeta: PageMeta | undefined, theirs: PageMeta, theirName: string, body: string): PageMeta | null {
  const meta = mergeMeta(baseMeta, cur.meta ?? {}, theirs) as PageMeta | null;
  if (!meta) return null;
  if (!baseMeta && cur.name === cur.remoteName && theirName !== cur.remoteName && theirs.title) meta.title = theirs.title;
  if (meta.layout === 'canvas' && meta.canvas !== undefined && splitBlocks(body).length !== parseBoxes(meta.canvas).length) return null;
  meta.modified = new Date().toISOString();
  return meta;
}
