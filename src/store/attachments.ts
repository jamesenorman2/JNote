import { DriveError, type DriveApi } from '../drive/client';
import { ATTACHMENTS_DIR, attachmentPath, mimeFor, parseAttachmentPath, safeFileName, uniqueFileName, attachmentRefs } from '../model/attachments';
import type { BlobRec, JNoteDB } from './db';

/** Files attached to pages. Kept on the device; uploaded to Drive by the sync engine; fetched from Drive on demand. */
export class Attachments {
  constructor(
    private readonly db: JNoteDB,
    private readonly drive: DriveApi,
    private readonly onChange: () => void = () => {},
  ) {}

  /** Store a new file for a page (marked for upload) and return the path to use in the page text. */
  async add(pageNodeId: string, data: Blob, preferredName: string): Promise<string> {
    const node = await this.db.nodes.get(await this.db.currentId(pageNodeId));
    const pageId = node?.meta?.id;
    if (!pageId) throw new Error('Page not found');
    const existing = (await this.db.blobs.where('pageId').equals(pageId).toArray()).map((b) => b.name);
    const name = uniqueFileName(safeFileName(preferredName, 'file'), existing);
    const rec: BlobRec = { id: `${pageId}/${name}`, pageId, name, mime: data.type || mimeFor(name), blob: data, dirty: 1 };
    await this.db.blobs.put(rec);
    this.onChange();
    return attachmentPath(pageId, name);
  }

  /** Same as add(), but for importers that already know the page's permanent id. Returns the stored file name. */
  async addForPageId(pageId: string, data: Blob, preferredName: string, takenNames: Set<string>): Promise<string> {
    const name = uniqueFileName(safeFileName(preferredName, 'file'), takenNames);
    takenNames.add(name);
    await this.db.blobs.put({ id: `${pageId}/${name}`, pageId, name, mime: data.type || mimeFor(name), blob: data, dirty: 1 });
    return name;
  }

  /** The file's content, from this device or (if online) from Drive. Undefined when it cannot be had right now. */
  async get(path: string, sectionId: string): Promise<Blob | undefined> {
    const ref = parseAttachmentPath(path);
    if (!ref) return undefined;
    const cached = await this.db.blobs.get(`${ref.pageId}/${ref.name}`);
    if (cached) return cached.blob;
    try {
      const section = await this.db.currentId(sectionId);
      const dir = await this.drive.findFolder(section, ATTACHMENTS_DIR);
      const pageDir = dir && (await this.drive.findFolder(dir.id, ref.pageId));
      const file = pageDir && (await this.drive.findFile(pageDir.id, ref.name));
      if (!file) return undefined;
      const blob = await this.drive.downloadBlob(file.id);
      const typed = blob.type ? blob : new Blob([blob], { type: mimeFor(ref.name) });
      await this.db.blobs.put({ id: `${ref.pageId}/${ref.name}`, pageId: ref.pageId, name: ref.name, mime: typed.type, blob: typed, driveId: file.id });
      return typed;
    } catch (e) {
      if (e instanceof TypeError || e instanceof DriveError) return undefined; // offline or Drive trouble: try again later
      throw e;
    }
  }

  /** Download, in the background, every attachment a page mentions so it works offline. */
  async prefetchFor(body: string, sectionId: string): Promise<void> {
    for (const path of attachmentRefs(body)) await this.get(path, sectionId);
  }
}
