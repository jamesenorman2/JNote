import type { DriveApi, DriveFile } from '../drive/client';
import type { PrintablePage } from '../export/print';
import { buildShareHtml } from '../export/share';

export interface ShareItem {
  id: string;
  name: string;
  link: string;
  created?: string;
}

const toItem = (f: DriveFile): ShareItem => ({ id: f.id, name: f.name, link: f.webViewLink ?? '', created: f.modifiedTime });

/**
 * View-only sharing: a snapshot of a page or section becomes a Google Doc in `.jnote/shared`, readable by anyone with the link.
 * It is a copy, so it never changes when the notes do, and it can be withdrawn at any time. Everything is read from Drive.
 */
export class Share {
  private folder?: string;
  constructor(
    private readonly drive: DriveApi,
    private readonly rootId: string,
  ) {}

  private async folderId(): Promise<string> {
    if (this.folder) return this.folder;
    const app = (await this.drive.findFolder(this.rootId, '.jnote')) ?? (await this.drive.createFolder(this.rootId, '.jnote'));
    const shared = (await this.drive.findFolder(app.id, 'shared')) ?? (await this.drive.createFolder(app.id, 'shared'));
    return (this.folder = shared.id);
  }

  async list(): Promise<ShareItem[]> {
    return (await this.drive.listChildren(await this.folderId())).map(toItem).sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''));
  }

  async create(
    title: string,
    pages: PrintablePage[],
    get: (path: string, sectionId: string) => Promise<Blob | undefined>,
  ): Promise<{ item: ShareItem; skipped: string[] }> {
    if (!pages.length) throw new Error('There is nothing to share yet. The pages may still be downloading.');
    const { html, skipped } = await buildShareHtml(title, pages, get);
    const doc = await this.drive.createConvertedDoc(await this.folderId(), title, html);
    try {
      await this.drive.shareWithLink(doc.id);
    } catch (e) {
      await this.drive.trash(doc.id).catch(() => {}); // never leave an unshared stray copy behind
      throw new Error(`Drive would not create a share link (${(e as Error).message}). Some Google accounts restrict link sharing.`);
    }
    const shared = await this.drive.getFile(doc.id);
    if (!shared.webViewLink) throw new Error('Drive did not return a link for the shared copy.');
    return { item: toItem(shared), skipped };
  }

  /** Withdraw a share: the link stops working and the copy goes to Drive's bin. */
  async stop(item: ShareItem): Promise<void> {
    await this.drive.stopSharing(item.id);
    await this.drive.trash(item.id);
  }
}
