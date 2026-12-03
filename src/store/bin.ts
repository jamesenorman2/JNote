import { binItemFrom, type BinItem } from '../model/bin';
import { DriveError, type DriveApi } from '../drive/client';
import type { SyncEngine } from '../sync/engine';

/** The recycle bin: Drive's `.jnote/trash` folder. Everything is read from Drive, so every device sees the same bin. */
export class Bin {
  constructor(
    private readonly drive: DriveApi,
    private readonly engine: Pick<SyncEngine, 'trashFolderId' | 'sync'>,
  ) {}

  async list(): Promise<BinItem[]> {
    const files = await this.drive.listChildren(await this.engine.trashFolderId());
    return files
      .map(binItemFrom)
      .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  }

  /** Put an item back where it was deleted from. Throws a readable error if that place is gone. */
  async restore(item: BinItem, rootId: string): Promise<void> {
    const trash = await this.engine.trashFolderId();
    let target = item.fromId;
    if (target && target !== rootId && !(await this.reachable(target, rootId, trash))) target = undefined;
    if (!target) {
      if (item.kind === 'folder') target = rootId; // comes back as a notebook of its own
      else throw new Error('The section this page was in no longer exists. Restore the section first (look for it in the bin).');
    }
    await this.drive.move(item.id, trash, target);
    await this.engine.sync();
  }

  /** True if the folder still exists and sits in the notes (not in the bin or Drive's trash). */
  private async reachable(id: string, rootId: string, trash: string): Promise<boolean> {
    let cur = id;
    for (let i = 0; i < 12 && cur !== rootId; i++) {
      if (cur === trash) return false;
      try {
        const f = await this.drive.getFile(cur);
        if (f.trashed || !f.parents?.length) return false;
        cur = f.parents[0];
      } catch (e) {
        if (e instanceof DriveError && e.status === 404) return false;
        throw e;
      }
    }
    return cur === rootId;
  }

  /** Remove from the bin. The item goes to Drive's own bin (recoverable there for 30 days), never straight to oblivion. */
  async purge(item: BinItem): Promise<void> {
    await this.drive.trash(item.id);
  }
}
