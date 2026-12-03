import type { DriveApi } from '../drive/client';
import { ATTACHMENTS_DIR } from '../model/attachments';
import type { SearchDoc } from './search';

export interface RemoteHit {
  doc: SearchDoc;
  fileName: string;
}

/**
 * Ask Drive to search inside attachments (it reads PDFs and text in images itself).
 * Hits are matched back to pages by the attachment's folder name, which is the page's id.
 * Only attachments found this way that the device has not read itself add anything new.
 */
export async function searchAttachmentsOnDrive(drive: DriveApi, query: string, docs: SearchDoc[]): Promise<RemoteHit[]> {
  const byPage = new Map(docs.filter((d) => d.pageId).map((d) => [d.pageId!, d]));
  const out: RemoteHit[] = [];
  const folderCache = new Map<string, Promise<{ name: string; parent?: string } | undefined>>();
  const folder = (id: string) => {
    if (!folderCache.has(id)) folderCache.set(id, drive.getFile(id).then((f) => ({ name: f.name, parent: f.parents?.[0] }), () => undefined));
    return folderCache.get(id)!;
  };
  for (const f of await drive.searchFullText(query)) {
    const dir = f.parents?.[0] && (await folder(f.parents[0]));
    const doc = dir && byPage.get(dir.name);
    const up = dir && dir.parent && (await folder(dir.parent));
    if (doc && up && up.name === ATTACHMENTS_DIR) out.push({ doc, fileName: f.name });
  }
  return out;
}
