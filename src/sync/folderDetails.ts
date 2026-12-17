import { DriveError, type DriveApi, type DriveFile } from '../drive/client';
import { isLocalId } from '../lib/id';
import { APP_DIR } from '../model/bin';
import { META_DIR, metaFileName, parseSidecar, serializeSidecar, SIDECAR_NAMES, splitRole } from '../model/sidecar';
import type { JNoteDB } from '../store/db';

const JSON_MIME = 'application/json';

/**
 * Folder details (colour, order of pages and sub-folders, role) kept in Drive at `.jnote/folders/<folder id>.json`,
 * so the notebook folders themselves hold only pages, folders and `_attachments`.
 * Also moves the old in-folder `_notebook.json` / `_group.json` / `_section.json` files ("legacy") across.
 */
export class FolderDetails {
  /** `.jnote/folders` in Drive, once known. */
  dir?: string;

  constructor(
    private readonly db: JNoteDB,
    private readonly drive: DriveApi,
    private readonly rootId: string,
  ) {}

  /**
   * A folder's details arrived: from `.jnote/folders/<id>.json`, or (legacy) an old _section.json etc. inside the folder.
   * Once a folder's details live in .jnote/folders, a legacy file is only noted for removal (older app versions may still write one).
   */
  async apply(f: DriveFile, folderId: string, legacy: boolean): Promise<'unknown' | 'done'> {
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

  /** `.jnote/folders` in Drive, created if needed (cached in kv `metaDirId`). */
  async dirId(): Promise<string> {
    if (this.dir) return this.dir;
    const cached = await this.db.getKv<string>('metaDirId');
    if (cached) return (this.dir = cached);
    const dot = (await this.drive.findFolder(this.rootId, APP_DIR)) ?? (await this.drive.createFolder(this.rootId, APP_DIR));
    const dir = (await this.drive.findFolder(dot.id, META_DIR)) ?? (await this.drive.createFolder(dot.id, META_DIR));
    await this.db.setKv('metaDirId', dir.id);
    return (this.dir = dir.id);
  }
  private async forgetDir(): Promise<void> {
    this.dir = undefined;
    await this.db.setKv('metaDirId', undefined);
  }

  /** Upload changed folder details, move old in-folder files across, then remove those. */
  async push(): Promise<void> {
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
        const dir = await this.dirId();
        let id = n.sidecarFileId;
        if (!id) {
          existing ??= new Map((await this.drive.listChildren(dir)).map((x) => [x.name, x]));
          id = existing.get(metaFileName(n.id))?.id;
        }
        f = id ? await this.drive.updateTextFile(id, content, JSON_MIME) : await this.drive.createTextFile(dir, metaFileName(n.id), content, JSON_MIME);
      } catch (e) {
        if (e instanceof DriveError && e.status === 404) {
          // The file or .jnote/folders was removed in Drive: start again next time.
          await this.forgetDir();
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

}
