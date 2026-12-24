import { isLocalId, localId } from '../lib/id';
import { fileNameFromTitle, uniqueName } from '../model/page';
import type { JNoteDB, NodeRec } from './db';

/**
 * Pages and folders that are on this device but cut off from the library, because the folder they were put in is no longer
 * there under that id. They can't be seen or synced, so they are either joined up again or offered back to the person.
 */

/** Join up anything whose folder merely changed id (its temporary id was swapped for Drive's while the page was being saved). */
export async function reattach(db: JNoteDB): Promise<number> {
  const lost = (await db.nodes.where('dirty').equals('create').toArray()).filter((n) => isLocalId(n.parentId));
  if (!lost.length) return 0;
  return db.transaction('rw', db.nodes, db.kv, async () => {
    let n = 0;
    for (const x of lost) {
      if (await db.nodes.get(x.parentId)) continue;
      const parentId = await db.currentId(x.parentId);
      if (parentId === x.parentId || !(await db.nodes.get(parentId))) continue;
      await db.nodes.update(x.id, { parentId });
      n++;
    }
    return n;
  });
}

/** Every page, split into those that can be reached from the library and those that can't. Pages in the bin are in neither. */
export async function sortPages(db: JNoteDB, rootId: string): Promise<{ inLibrary: NodeRec[]; strays: NodeRec[] }> {
  const nodes = await db.nodes.toArray();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inLibrary: NodeRec[] = [];
  const strays: NodeRec[] = [];
  for (const p of nodes) {
    if (p.kind !== 'page') continue;
    let binned = false;
    let top: NodeRec | undefined = p;
    let last = p;
    for (let i = 0; top && i < 60; i++) {
      if (top.dirty === 'trash') binned = true;
      last = top;
      top = byId.get(top.parentId);
    }
    if (binned) continue;
    (last.parentId === rootId ? inLibrary : strays).push(p);
  }
  return { inLibrary, strays };
}

/** Remove a stray for good, once there is a fresh copy of it. */
export async function forgetStray(db: JNoteDB, n: NodeRec): Promise<void> {
  await db.transaction('rw', db.nodes, db.bodies, db.blobs, async () => {
    await db.nodes.delete(n.id);
    await db.bodies.delete(n.id);
    if (n.meta?.id) await db.blobs.where('pageId').equals(n.meta.id).delete();
  });
}

export const RECOVERED = 'Recovered notes';
/** OneNote page ids start with their section's id, so pages from one section can be kept together. */
const sectionOf = (n: NodeRec): string => /^\{[^}]+\}/.exec(String(n.meta?.onenote_id ?? ''))?.[0] ?? n.parentId;

/**
 * Put strays back where they can be seen: beside the other notes from the same OneNote section if there are any, otherwise in
 * a "Recovered notes" notebook with one folder per section. Returns how many were put back. They then sync like any new note.
 */
export async function restoreStrays(db: JNoteDB, rootId: string): Promise<number> {
  await reattach(db);
  const { inLibrary, strays } = await sortPages(db, rootId);
  if (!strays.length) return 0;
  const home = new Map<string, string>();
  for (const p of inLibrary) if (p.meta?.onenote_id) home.set(sectionOf(p), p.parentId);
  const have = new Set(inLibrary.map((p) => p.meta?.onenote_id).filter(Boolean));
  const groups = new Map<string, NodeRec[]>();
  for (const s of strays) if (!have.has(s.meta?.onenote_id as string)) groups.set(sectionOf(s), [...(groups.get(sectionOf(s)) ?? []), s]);

  return db.transaction('rw', db.nodes, async () => {
    const names = async (id: string) => (await db.nodes.where('parentId').equals(id).toArray()).filter((n) => n.dirty !== 'trash').map((n) => n.name);
    const make = async (parentId: string, name: string, role: 'notebook' | 'section') => {
      const f: NodeRec = { id: localId(), kind: 'folder', parentId, name: uniqueName(fileNameFromTitle(name), await names(parentId)), role, sidecar: {}, sidecarDirty: true, dirty: 'create' };
      await db.nodes.put(f);
      return f.id;
    };
    let book: string | undefined;
    let n = 0;
    for (const [key, pages] of groups) {
      let to = home.get(key);
      if (!to) {
        book ??= await make(rootId, RECOVERED, 'notebook');
        const first = pages.map((p) => p.meta?.title ?? p.name).find((t) => !/^untitled/i.test(t)) ?? 'Notes';
        to = await make(book, `${first.slice(0, 40)} and others`, 'section');
      }
      const taken = await names(to);
      for (const p of pages) {
        const name = uniqueName(p.name, taken);
        taken.push(name);
        await db.nodes.put({ ...p, parentId: to, name, dirty: isLocalId(p.id) ? 'create' : 'update' });
        n++;
      }
    }
    return n;
  });
}
