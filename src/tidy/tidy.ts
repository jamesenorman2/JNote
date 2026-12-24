import { isLocalId, localId, ulid } from '../lib/id';
import { attachmentPath, attachmentRefs, mimeFor, parseAttachmentPath, uniqueFileName } from '../model/attachments';
import { canvasToFlow, parseBoxes, splitBlocks } from '../model/canvas';
import { fileNameFromTitle, uniqueName } from '../model/page';
import { indexNodes, notebooks, pagesOf, type Index } from '../model/tree';
import type { Sidecar } from '../model/sidecar';
import type { BlobRec, JNoteDB, NodeRec } from '../store/db';
import { combine, findMatches, hasText, isUntitled, possibleMatches, relink, titleFrom, type Prints } from './text';
import { splitPath, type TidyPlan } from './plan';

/** Where the originals of combined notes, second copies and emptied folders go. Nothing is ever deleted. */
export const ORIGINALS = 'Before tidy-up';
const UNDO_KEY = 'tidyUndo';
/** Plans already carried out on this device. */
const APPLIED_KEY = 'tidyApplied';

export interface Merge {
  key: string;
  ids: string[];
  titles: string[];
  title: string;
  to?: string;
  /** Nothing to combine: the first note already has everything, so the others just step aside. */
  same: boolean;
}

export interface Preview {
  plan: TidyPlan;
  merges: Merge[];
  /** Untitled notes with nothing in them. */
  empty: string[];
  /** Notes called "Untitled" that will be named after their first line. */
  naming: Array<{ id: string; title: string }>;
  foldersMoving: number;
  pagesMoving: number;
}

export interface TidyResult {
  notes: number;
  combined: number;
  copies: number;
  setAside: number;
  /** Notes that couldn't be combined just now (a picture could not be fetched), left exactly as they were. */
  skipped: string[];
}

interface UndoRec {
  planId: string;
  at: string;
  nodes: Array<{ id: string; parentId: string; name: string; title?: string; movedTo: string; newName: string; newTitle?: string }>;
  sidecars: Array<{ id: string; sidecar?: Sidecar }>;
  /** Folders and combined notes this made. */
  made: Array<{ id: string; kind: 'folder' | 'page'; body?: string }>;
}

export interface TidyDeps {
  db: JNoteDB;
  rootId: string;
  /** The file behind a link in a page, or undefined if it can't be had right now. */
  file: (path: string, folderId: string) => Promise<Blob | undefined>;
  /** Runs with syncing held off, so nothing changes underneath. */
  exclusive: <T>(fn: () => Promise<T>) => Promise<T>;
  onChange: () => void;
}

const print = async (b: Blob): Promise<string> => {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await new Response(b).arrayBuffer()));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
};

/** Pages that can be reached from the top of the library, outside the folders that are to be left alone. */
function reachable(ix: Index, leave: Set<string>): NodeRec[] {
  const out: NodeRec[] = [];
  const stack = (ix.kids.get(ix.rootId) ?? []).filter((n) => n.name !== '.jnote' && n.name !== ORIGINALS);
  while (stack.length) {
    const n = stack.pop()!;
    if (leave.has(n.id)) continue;
    if (n.kind === 'page') out.push(n);
    else stack.push(...(ix.kids.get(n.id) ?? []));
  }
  return out;
}

const flowText = (n: NodeRec, body: string): string => (n.meta?.layout === 'canvas' ? canvasToFlow(splitBlocks(body), parseBoxes(n.meta.canvas)) : body);

async function fingerprints(d: TidyDeps, pages: Array<{ node: NodeRec; body: string }>): Promise<{ prints: Prints; missing: Set<string> }> {
  const prints: Prints = new Map();
  const missing = new Set<string>();
  const todo = pages.flatMap((p) => attachmentRefs(p.body).map((ref) => ({ ref, page: p.node })));
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let t = todo.shift(); t; t = todo.shift()) {
        const blob = await d.file(t.ref, t.page.parentId);
        if (blob) prints.set(t.ref, await print(blob));
        else missing.add(t.page.id);
      }
    }),
  );
  return { prints, missing };
}

/** Work out everything the tidy-up would do, changing nothing. */
export async function previewTidy(d: TidyDeps, plan: TidyPlan): Promise<Preview> {
  const ix = indexNodes(await d.db.nodes.toArray(), d.rootId);
  // Second time round, only what is filed by path still counts (for notes that arrive later): anything the person has
  // since moved or renamed themselves stays how they left it.
  if ((await d.db.getKv<string[]>(APPLIED_KEY))?.includes(plan.id)) {
    plan = { ...plan, notebooks: [], pages: [], merges: [], folders: plan.folders.filter((f) => !ix.byId.has(f.from)) };
  }
  const pages = reachable(ix, new Set(plan.leave));
  const inScope = new Set(pages.map((p) => p.id));
  const bodies = new Map((await d.db.bodies.bulkGet(pages.map((p) => p.id))).filter((b) => !!b).map((b) => [b.id, b.body]));
  const titleOf = (id: string) => ix.byId.get(id)?.meta?.title || ix.byId.get(id)?.name || 'Untitled';

  const merges: Merge[] = [];
  const taken = new Set<string>();
  const planned = new Map(plan.pages.map((p) => [p.id, p]));
  for (const m of plan.merges) {
    const ids = m.ids.filter((id) => inScope.has(id) && bodies.has(id) && !taken.has(id));
    if (ids.length < 2) continue;
    ids.forEach((id) => taken.add(id));
    merges.push({ key: ids.join('+'), ids, titles: ids.map(titleOf), title: m.title, to: m.to, same: false });
  }

  const notes = pages
    .filter((p) => bodies.has(p.id) && !taken.has(p.id))
    .map((p) => ({ id: p.id, title: titleOf(p.id), body: bodies.get(p.id)!, modified: p.meta?.modified ?? '' }));
  const maybe = new Set(possibleMatches(notes));
  const close = notes.filter((n) => maybe.has(n.id));
  const { prints } = await fingerprints(d, close.filter((n) => attachmentRefs(n.body).length).map((n) => ({ node: ix.byId.get(n.id)!, body: n.body })));
  for (const g of findMatches(close, prints)) {
    const ids = [g.keep, ...g.others];
    ids.forEach((id) => taken.add(id));
    const named = ids.map(titleOf).find((t) => !isUntitled(t));
    merges.push({ key: ids.join('+'), ids, titles: ids.map(titleOf), title: planned.get(g.keep)?.title ?? (isUntitled(titleOf(g.keep)) ? named ?? titleOf(g.keep) : titleOf(g.keep)), same: g.same });
  }

  const empty: string[] = [];
  const naming: Preview['naming'] = [];
  for (const n of notes) {
    if (taken.has(n.id) || planned.get(n.id)?.title || !isUntitled(ix.byId.get(n.id)?.meta?.title ?? n.title)) continue;
    if (!hasText(n.body)) empty.push(n.id);
    else {
      const title = titleFrom(n.body);
      if (title) naming.push({ id: n.id, title });
    }
  }
  const folder = (ref: string) => findFolder(ix, ref);
  return {
    plan, merges, empty, naming,
    foldersMoving: plan.folders.filter((f) => folder(f.from) && pathOf(ix, folder(f.from)!.id) !== splitPath(f.to).join('/')).length,
    pagesMoving: plan.pages.filter((p) => p.to && inScope.has(p.id)).length,
  };
}

function pathOf(ix: Index, id: string): string {
  const names: string[] = [];
  for (let n = ix.byId.get(id); n; n = ix.byId.get(n.parentId)) names.unshift(n.name);
  return names.join('/');
}

function findFolder(ix: Index, ref: string): NodeRec | undefined {
  const byId = ix.byId.get(ref);
  if (byId) return byId.kind === 'folder' ? byId : undefined;
  let parent = ix.rootId;
  let hit: NodeRec | undefined;
  for (const seg of splitPath(ref)) {
    hit = (ix.kids.get(parent) ?? []).find((n) => n.kind === 'folder' && n.name.toLowerCase() === fileNameFromTitle(seg).toLowerCase());
    if (!hit) return undefined;
    parent = hit.id;
  }
  return hit;
}

/** The library held in memory while it is being rearranged; written back in one go at the end. */
class Shelf {
  readonly nodes: Map<string, NodeRec>;
  readonly made: UndoRec['made'] = [];
  constructor(all: NodeRec[], private readonly rootId: string, private readonly leave: Set<string>) {
    this.nodes = new Map(all.filter((n) => n.dirty !== 'trash').map((n) => [n.id, { ...n }]));
  }
  kids(id: string): NodeRec[] {
    return [...this.nodes.values()].filter((n) => n.parentId === id);
  }
  /** Names in use by folders, or by pages (a folder and a page may share one: they are different files in Drive). */
  names(id: string, kind: NodeRec['kind'], except?: string): string[] {
    return this.kids(id).filter((n) => n.kind === kind && n.id !== except).map((n) => n.name);
  }
  index(): Index {
    return indexNodes([...this.nodes.values()], this.rootId);
  }
  /** Inside (or is) `id`. */
  within(node: string, id: string): boolean {
    for (let n = this.nodes.get(node); n; n = this.nodes.get(n.parentId)) if (n.id === id) return true;
    return false;
  }
  child(parentId: string, name: string): NodeRec | undefined {
    return this.kids(parentId).find((n) => n.kind === 'folder' && n.name.toLowerCase() === name.toLowerCase());
  }
  ensure(path: string[]): string {
    let id = this.rootId;
    for (const seg of path) {
      const name = fileNameFromTitle(seg);
      const hit = this.child(id, name);
      if (hit) id = hit.id;
      else {
        const f: NodeRec = { id: localId(), kind: 'folder', parentId: id, name: uniqueName(name, this.names(id, 'folder')), role: id === this.rootId ? 'notebook' : 'section', sidecar: {}, sidecarDirty: true, dirty: 'create' };
        this.nodes.set(f.id, f);
        this.made.push({ id: f.id, kind: 'folder' });
        id = f.id;
      }
    }
    return id;
  }
  private touch(n: NodeRec): void {
    if (n.dirty !== 'create') n.dirty = 'update';
  }
  setSidecar(id: string, patch: Partial<Sidecar>): void {
    const n = this.nodes.get(id);
    if (!n) return;
    n.sidecar = { ...n.sidecar, ...patch };
    n.sidecarDirty = true;
  }
  placeFolder(n: NodeRec, parentId: string, name: string): void {
    const next = uniqueName(fileNameFromTitle(name), this.names(parentId, 'folder', n.id));
    if (n.parentId === parentId && n.name === next) return;
    n.parentId = parentId;
    n.name = next;
    this.touch(n);
  }
  /** Folder `n` becomes `to`. If there is already a folder there, its contents go in with what's there. */
  folder(n: NodeRec, to: string[]): boolean {
    const parentId = this.ensure(to.slice(0, -1));
    const name = fileNameFromTitle(to[to.length - 1]);
    const there = this.child(parentId, name);
    if (there && there.id !== n.id) {
      if (this.within(there.id, n.id)) return false;
      this.pour(n, there);
      return true;
    }
    if (this.within(parentId, n.id)) return false;
    this.placeFolder(n, parentId, name);
    return true;
  }
  private pour(from: NodeRec, into: NodeRec): void {
    const ix = this.index();
    for (const row of pagesOf(ix, from)) this.page(row.node, into.id, row.level);
    for (const f of this.kids(from.id).filter((k) => k.kind === 'folder')) {
      const twin = this.child(into.id, f.name);
      if (twin && twin.id !== f.id && !this.leave.has(f.id) && !this.leave.has(twin.id)) this.pour(f, twin);
      else this.placeFolder(f, into.id, f.name);
    }
    if (!this.kids(from.id).length) this.setAside(from, 'Emptied folders');
  }
  isAside(id: string): boolean {
    const top = this.child(this.rootId, ORIGINALS);
    return !!top && this.within(id, top.id);
  }
  setAside(n: NodeRec, where: string): void {
    const id = this.ensure([ORIGINALS, where]);
    if (n.kind === 'folder') this.placeFolder(n, id, n.name);
    else this.page(n, id);
  }
  page(p: NodeRec, folderId: string, level = 0): void {
    if (p.parentId === folderId) return;
    const mid = p.meta?.id;
    const from = this.nodes.get(p.parentId);
    // Keep the order people see now, at both ends, before the page changes hands.
    const order = (id: string) => pagesOf(this.index(), this.nodes.get(id)).filter((r) => r.node.meta?.id).map((r) => ({ id: r.node.meta!.id!, level: r.level }));
    const target = order(folderId);
    p.name = uniqueName(p.name.replace(/ \(\d+\)$/, '') === fileNameFromTitle(p.meta?.title ?? p.name) ? fileNameFromTitle(p.meta?.title ?? p.name) : p.name, this.names(folderId, 'page'));
    p.parentId = folderId;
    this.touch(p);
    if (!mid) return;
    if (from?.sidecar?.pages) this.setSidecar(from.id, { pages: from.sidecar.pages.filter((e) => e.id !== mid) });
    this.setSidecar(folderId, { pages: [...target.filter((e) => e.id !== mid), { id: mid, level }] });
  }
  title(p: NodeRec, title: string): void {
    if (p.meta?.title === title) return;
    p.meta = { ...p.meta, title }; // `modified` stays as it was: nobody has edited the note
    p.name = uniqueName(fileNameFromTitle(title), this.names(p.parentId, 'page', p.id));
    this.touch(p);
  }
}

/** Do it. Everything lands in one step on this device, then syncs. `skip` holds the keys of merges the person unticked. */
export async function applyTidy(d: TidyDeps, preview: Preview, skip: Set<string> = new Set()): Promise<TidyResult> {
  const { plan } = preview;
  const merges = preview.merges.filter((m) => !skip.has(m.key));
  const result: TidyResult = { notes: 0, combined: 0, copies: 0, setAside: 0, skipped: [] };

  // Anything that may need the network comes first; the change itself is then all or nothing.
  const files = new Map<string, Blob>();
  const ready: Array<{ m: Merge; prints: Prints }> = [];
  for (const m of merges.filter((x) => !x.same)) {
    const parts: Array<{ node: NodeRec; body: string }> = [];
    for (const id of m.ids) {
      const node = await d.db.nodes.get(id);
      const body = (await d.db.bodies.get(id))?.body;
      if (node && body !== undefined) parts.push({ node, body });
    }
    const got = await fingerprints({ ...d, file: async (path, folder) => {
      const b = await d.file(path, folder);
      if (b) files.set(path, b);
      return b;
    } }, parts);
    if (parts.length === m.ids.length && !got.missing.size) ready.push({ m, prints: got.prints });
    else result.skipped.push(m.title);
  }

  await d.exclusive(() =>
    d.db.transaction('rw', d.db.nodes, d.db.bodies, d.db.blobs, d.db.kv, async () => {
      const before = await d.db.nodes.toArray();
      const leave = new Set(plan.leave);
      const shelf = new Shelf(before, d.rootId, leave);
      const allowed = new Set(reachable(shelf.index(), leave).map((p) => p.id));

      for (const f of plan.folders) {
        const n = findFolder(shelf.index(), f.from);
        if (n && !leave.has(n.id)) shelf.folder(n, splitPath(f.to));
      }
      for (const p of plan.pages) {
        const n = shelf.nodes.get(p.id);
        if (!n || n.kind !== 'page' || !allowed.has(p.id)) continue;
        if (p.to) shelf.page(n, shelf.ensure(splitPath(p.to)));
        if (p.title) shelf.title(n, p.title);
      }
      for (const t of preview.naming) {
        const n = shelf.nodes.get(t.id);
        if (n && allowed.has(t.id) && isUntitled(n.meta?.title)) shelf.title(n, t.title);
      }
      for (const id of preview.empty) {
        const n = shelf.nodes.get(id);
        const body = (await d.db.bodies.get(id))?.body;
        if (!n || !allowed.has(id) || body === undefined || hasText(body)) continue; // written in since the preview
        shelf.setAside(n, 'Empty notes');
        result.setAside++;
      }
      for (const m of merges.filter((x) => x.same)) {
        const keep = shelf.nodes.get(m.ids[0]);
        const others = m.ids.slice(1).map((id) => shelf.nodes.get(id));
        if (!keep || !allowed.has(keep.id)) continue;
        if (isUntitled(keep.meta?.title)) shelf.title(keep, m.title);
        const tags = [...new Set([keep, ...others].flatMap((n) => n?.meta?.tags ?? []))];
        if (tags.length > (keep.meta?.tags?.length ?? 0)) {
          keep.meta = { ...keep.meta, tags };
          if (keep.dirty !== 'create') keep.dirty = 'update';
        }
        for (const o of others) {
          if (!o || !allowed.has(o.id)) continue;
          shelf.setAside(o, 'Second copies');
          result.copies++;
        }
      }
      const newBodies: Array<{ id: string; body: string; rev: number }> = [];
      const newBlobs: BlobRec[] = [];
      for (const { m, prints } of ready) {
        const parts: Array<{ node: NodeRec; title: string; body: string }> = [];
        for (const id of m.ids) {
          const node = shelf.nodes.get(id);
          const body = (await d.db.bodies.get(id))?.body;
          if (node && body !== undefined && allowed.has(id)) parts.push({ node, title: node.meta?.title ?? node.name, body: flowText(node, body) });
        }
        if (parts.length !== m.ids.length || parts.some((p) => attachmentRefs(p.body).some((r) => !files.has(r)))) {
          result.skipped.push(m.title); // changed since the preview
          continue;
        }
        const pageId = ulid();
        const text = combine(parts, prints);
        const names: string[] = [];
        const to = new Map<string, string>();
        for (const ref of attachmentRefs(text)) {
          const name = uniqueFileName(parseAttachmentPath(ref)?.name ?? 'file', names);
          names.push(name);
          to.set(ref, attachmentPath(pageId, name));
          const blob = files.get(ref)!;
          newBlobs.push({ id: `${pageId}/${name}`, pageId, name, mime: blob.type || mimeFor(name), blob, dirty: 1 });
        }
        const folderId = m.to ? shelf.ensure(splitPath(m.to)) : parts[0].node.parentId;
        const dates = (k: 'created' | 'modified') => parts.map((p) => p.node.meta?.[k]).filter((x): x is string => !!x).sort();
        const node: NodeRec = {
          id: localId(), kind: 'page', parentId: folderId, loaded: true, dirty: 'create', name: '',
          meta: {
            id: pageId, title: m.title, created: dates('created')[0], modified: dates('modified').pop(),
            tags: [...new Set(parts.flatMap((p) => p.node.meta?.tags ?? []))], layout: 'flow',
            ...(parts.some((p) => p.node.meta?.pinned) ? { pinned: true } : {}),
          },
        };
        for (const p of parts) shelf.setAside(p.node, 'Combined notes');
        node.name = uniqueName(fileNameFromTitle(m.title), shelf.names(folderId, 'page'));
        const body = relink(text, to);
        shelf.nodes.set(node.id, node);
        shelf.made.push({ id: node.id, kind: 'page', body });
        newBodies.push({ id: node.id, body, rev: 1 });
        result.combined++;
      }

      // Folders this has emptied step aside too. Ones that were empty to begin with are left where they are.
      const held = new Set(before.filter((n) => n.dirty !== 'trash').map((n) => n.parentId));
      for (let again = true; again; ) {
        again = false;
        for (const f of [...shelf.nodes.values()]) {
          if (f.kind !== 'folder' || !held.has(f.id) || leave.has(f.id) || shelf.kids(f.id).length || shelf.isAside(f.id)) continue;
          shelf.setAside(f, 'Emptied folders');
          again = true;
        }
      }

      // Notebooks in the order asked for; any others follow, and the originals come last.
      const wanted = plan.notebooks.map((n) => fileNameFromTitle(n.name).toLowerCase());
      const rank = (n: NodeRec) => (n.name === ORIGINALS ? 1e6 : wanted.includes(n.name.toLowerCase()) ? wanted.indexOf(n.name.toLowerCase()) : 1e3 + (n.sidecar?.order ?? 1e3));
      if (wanted.length || shelf.child(d.rootId, ORIGINALS)) notebooks(shelf.index()).sort((a, b) => rank(a) - rank(b)).forEach((n, i) => {
        if (n.sidecar?.order !== i) shelf.setSidecar(n.id, { order: i });
      });

      // A new folder nothing ended up in is not worth making.
      for (let again = true; again; ) {
        again = false;
        for (const f of shelf.made.filter((x) => x.kind === 'folder' && shelf.nodes.has(x.id))) {
          if (shelf.kids(f.id).length) continue;
          shelf.nodes.delete(f.id);
          again = true;
        }
      }

      const undo: UndoRec = { planId: plan.id, at: new Date().toISOString(), nodes: [], sidecars: [], made: shelf.made.filter((x) => shelf.nodes.has(x.id)) };
      const was = new Map(before.map((n) => [n.id, n]));
      const changed: NodeRec[] = [];
      for (const n of shelf.nodes.values()) {
        const o = was.get(n.id);
        if (!o) {
          changed.push(n);
          continue;
        }
        const moved = o.parentId !== n.parentId || o.name !== n.name || o.meta !== n.meta;
        if (moved) undo.nodes.push({ id: n.id, parentId: o.parentId, name: o.name, title: o.meta?.title, movedTo: n.parentId, newName: n.name, newTitle: n.meta?.title });
        if (n.sidecar !== o.sidecar) undo.sidecars.push({ id: n.id, sidecar: o.sidecar });
        if (moved || n.sidecar !== o.sidecar) changed.push(n);
        if (n.kind === 'page' && o.parentId !== n.parentId) result.notes++;
      }
      // Safety net: every note that was there must still be there, somewhere that can be reached.
      const after = indexNodes([...shelf.nodes.values()], d.rootId);
      const all = (ix: Index) => new Set([...reachable(ix, new Set()), ...underOriginals(ix)].map((n) => n.id));
      const still = all(after);
      for (const id of all(indexNodes(before, d.rootId))) if (!still.has(id)) throw new Error('Tidy-up stopped: it would have lost a note.');

      await d.db.nodes.bulkPut(changed);
      await d.db.bodies.bulkPut(newBodies);
      await d.db.blobs.bulkPut(newBlobs);
      await d.db.setKv(UNDO_KEY, undo);
      await d.db.setKv(APPLIED_KEY, [...new Set([...((await d.db.getKv<string[]>(APPLIED_KEY)) ?? []), plan.id])]);
    }),
  );
  d.onChange();
  return result;
}

function underOriginals(ix: Index): NodeRec[] {
  const top = (ix.kids.get(ix.rootId) ?? []).find((n) => n.name === ORIGINALS);
  const out: NodeRec[] = [];
  for (const stack = top ? [top] : []; stack.length; ) {
    const n = stack.pop()!;
    if (n.kind === 'page') out.push(n);
    stack.push(...(ix.kids.get(n.id) ?? []));
  }
  return out;
}

/** When the last tidy-up on this device was done, if it can still be undone. */
export const tidyDone = async (db: JNoteDB): Promise<{ planId: string; at: string } | undefined> => db.getKv<UndoRec>(UNDO_KEY);

/** Put every folder and note back where it was, with its old name. Notes edited since keep their edits. */
export async function undoTidy(d: TidyDeps): Promise<void> {
  await d.exclusive(() =>
    d.db.transaction('rw', d.db.nodes, d.db.bodies, d.db.blobs, d.db.kv, async () => {
      const u = await d.db.getKv<UndoRec>(UNDO_KEY);
      if (!u) return;
      const mark = (n: NodeRec): NodeRec => ({ ...n, dirty: n.dirty === 'create' ? 'create' : 'update' });
      for (const s of u.nodes) {
        const n = await d.db.nodes.get(s.id);
        if (!n || n.dirty === 'trash') continue;
        const here = n.parentId === (await d.db.currentId(s.movedTo)); // moved again by hand since: leave it where they put it
        const meta = n.kind === 'page' && n.meta?.title === s.newTitle ? { ...n.meta, title: s.title } : n.meta;
        const named = n.name === s.newName;
        if (!here && !named) continue;
        await d.db.nodes.put(mark({ ...n, meta, parentId: here ? s.parentId : n.parentId, name: named ? s.name : n.name }));
      }
      for (const s of u.sidecars) {
        const n = await d.db.nodes.get(s.id);
        if (n) await d.db.nodes.put({ ...n, sidecar: s.sidecar, sidecarDirty: true });
      }
      const drop = async (n: NodeRec) => (isLocalId(n.id) ? d.db.removeSubtree(n.id) : void (await d.db.nodes.put({ ...n, dirty: 'trash' })));
      for (const m of u.made.filter((x) => x.kind === 'page')) {
        const n = await d.db.nodes.get(await d.db.currentId(m.id));
        if (n && (await d.db.bodies.get(n.id))?.body === m.body) await drop(n);
      }
      for (const m of u.made.filter((x) => x.kind === 'folder').reverse()) {
        const n = await d.db.nodes.get(await d.db.currentId(m.id));
        if (n && !(await d.db.nodes.where('parentId').equals(n.id).filter((k) => k.dirty !== 'trash').count())) await drop(n);
      }
      await d.db.kv.delete(UNDO_KEY);
      await d.db.setKv(APPLIED_KEY, ((await d.db.getKv<string[]>(APPLIED_KEY)) ?? []).filter((x) => x !== u.planId));
    }),
  );
  d.onChange();
}
