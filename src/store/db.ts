import Dexie, { type Table } from 'dexie';
import type { PageMeta } from '../model/page';
import type { Sidecar, SidecarRole } from '../model/sidecar';

export interface NodeRec {
  /** Drive file id, or `local-…` until it has been created in Drive. */
  id: string;
  kind: 'folder' | 'page';
  /** Containing folder (the JNote root folder for notebooks). */
  parentId: string;
  /** Folder name, or page file name without ".md". */
  name: string;

  // Folders
  role?: SidecarRole;
  sidecar?: Sidecar;
  sidecarFileId?: string;
  sidecarVersion?: string;
  sidecarDirty?: boolean;
  /** 'meta' once the sidecar lives in .jnote/folders (sidecarFileId then points there). */
  sidecarHome?: 'meta';
  /** An old in-folder _section.json etc. still to be removed from Drive after moving it to .jnote/folders. */
  legacySidecarId?: string;

  // Pages (the body lives in `bodies`, so listing pages stays cheap)
  meta?: PageMeta;
  loaded?: boolean;

  // Sync state
  remoteVersion?: string;
  remoteName?: string;
  /** The folder Drive last told us the page is in; lets a plain edit skip the pre-upload lookup. */
  remoteParentId?: string;
  dirty?: 'create' | 'update' | 'trash';
}

export interface BodyRec {
  id: string;
  body: string;
  /** Bumped only when the body changes from outside the editor (remote edit), so the editor knows to reload. */
  rev: number;
  /** The text as Drive last had it (what both sides started from), used to merge simultaneous edits. */
  base?: string;
  /** The page details (front matter) as Drive last had them, to merge details the same way. */
  baseMeta?: PageMeta;
}

/** Text pulled out of an attachment so it can be searched. `text` is empty when nothing could be read. */
export interface ExtractedRec {
  /** Same id as the BlobRec it came from. */
  id: string;
  pageId: string;
  name: string;
  text: string;
  method: string;
  at: string;
}

/** A file attached to a page (image, PDF, …), kept on this device and mirrored to Drive. */
export interface BlobRec {
  /** `${pageMetaId}/${fileName}` */
  id: string;
  /** The page's permanent id (front matter `id`). */
  pageId: string;
  name: string;
  mime: string;
  blob: Blob;
  driveId?: string;
  /** 1 while the file still has to be uploaded (indexed; left undefined once uploaded). */
  dirty?: 1;
}

export class JNoteDB extends Dexie {
  nodes!: Table<NodeRec, string>;
  bodies!: Table<BodyRec, string>;
  kv!: Table<{ key: string; value: unknown }, string>;
  blobs!: Table<BlobRec, string>;
  extracted!: Table<ExtractedRec, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      nodes: 'id, parentId, kind, dirty',
      bodies: 'id',
      kv: 'key',
    });
    this.version(2).stores({
      nodes: 'id, parentId, kind, dirty',
      bodies: 'id',
      kv: 'key',
      blobs: 'id, pageId, dirty',
    });
    this.version(3).stores({
      nodes: 'id, parentId, kind, dirty',
      bodies: 'id',
      kv: 'key',
      blobs: 'id, pageId, dirty',
      extracted: 'id, pageId',
    });
  }

  async getKv<T>(key: string): Promise<T | undefined> {
    return (await this.kv.get(key))?.value as T | undefined;
  }
  setKv(key: string, value: unknown): Promise<string> {
    return this.kv.put({ key, value });
  }

  /** Old id -> new id for nodes whose temporary local id was swapped for a Drive id. */
  async aliases(): Promise<Record<string, string>> {
    return (await this.getKv<Record<string, string>>('aliases')) ?? {};
  }

  /** The id a node currently has, following any swaps (a stale local id still finds its node). */
  async currentId(id: string): Promise<string> {
    if (await this.nodes.get(id)) return id;
    const a = await this.aliases();
    let cur = id;
    for (let i = 0; i < 5 && a[cur]; i++) cur = a[cur];
    return cur;
  }

  /** Swap a temporary local id for the real Drive id, repointing children and the body. */
  async replaceId(oldId: string, newId: string, patch: Partial<NodeRec> = {}): Promise<void> {
    await this.transaction('rw', this.nodes, this.bodies, this.kv, async () => {
      const aliases = await this.aliases();
      aliases[oldId] = newId;
      const keys = Object.keys(aliases);
      for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete aliases[k]; // keep it small
      await this.setKv('aliases', aliases);
      const node = await this.nodes.get(oldId);
      if (!node) return;
      await this.nodes.delete(oldId);
      await this.nodes.put({ ...node, ...patch, id: newId });
      const body = await this.bodies.get(oldId);
      if (body) {
        await this.bodies.delete(oldId);
        await this.bodies.put({ ...body, id: newId });
      }
      await this.nodes.where('parentId').equals(oldId).modify({ parentId: newId });
    });
  }

  /** Delete a node and everything beneath it. */
  async removeSubtree(id: string): Promise<void> {
    await this.transaction('rw', this.nodes, this.bodies, async () => {
      const stack = [id];
      while (stack.length) {
        const cur = stack.pop()!;
        const kids = await this.nodes.where('parentId').equals(cur).primaryKeys();
        stack.push(...kids);
        await this.nodes.delete(cur);
        await this.bodies.delete(cur);
      }
    });
  }
}
