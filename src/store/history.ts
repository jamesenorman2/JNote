import type { DriveApi, DriveRevision } from '../drive/client';
import { isLocalId } from '../lib/id';
import { parsePage } from '../model/page';
import type { JNoteDB } from './db';
import type { Repo } from './repo';
import type { SyncEngine } from '../sync/engine';

export interface Version extends DriveRevision {
  /** The newest version is the page as it is on Drive now. */
  current: boolean;
}

/** Page history from Drive's version history. */
export class History {
  constructor(
    private readonly db: JNoteDB,
    private readonly drive: DriveApi,
    private readonly repo: Repo,
    private readonly engine: Pick<SyncEngine, 'sync'>,
  ) {}

  private async driveId(pageNodeId: string): Promise<string> {
    const id = await this.db.currentId(pageNodeId);
    if (isLocalId(id)) throw new Error('This page has not been saved to Drive yet, so it has no history.');
    return id;
  }

  async list(pageNodeId: string): Promise<Version[]> {
    await this.engine.sync().catch(() => {}); // so your latest edits are saved as a version before you look
    const revs = await this.drive.listRevisions(await this.driveId(pageNodeId));
    return revs.map((r, i) => ({ ...r, current: i === 0 }));
  }

  async preview(pageNodeId: string, v: Version): Promise<{ title?: string; body: string }> {
    const text = await this.drive.downloadRevisionText(await this.driveId(pageNodeId), v.id);
    const p = parsePage(text);
    return { title: p.meta.title, body: p.body };
  }

  async restore(pageNodeId: string, v: Version): Promise<void> {
    const { title, body } = await this.preview(pageNodeId, v);
    await this.repo.replacePageBody(pageNodeId, body, title);
  }

  async setKeep(pageNodeId: string, v: Version, keep: boolean): Promise<void> {
    await this.drive.setRevisionKeep(await this.driveId(pageNodeId), v.id, keep);
  }
}
