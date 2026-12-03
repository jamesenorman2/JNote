import type { JNoteDB } from '../store/db';
import { canExtract, extractText, isOcrName, type Extracted } from './extract';

export type Extractor = (blob: Blob, name: string) => Promise<Extracted | undefined>;

export interface IndexerOptions {
  extract?: Extractor;
  /** OCR downloads its engine, so it only runs while online. */
  online?: () => boolean;
  now?: () => Date;
}

/**
 * Reads the text out of attachments held on this device, one at a time, and remembers it in the local database.
 * Files already read (even if nothing was found) are not read again; ones that failed are retried on the next run.
 */
export async function indexAttachments(
  db: JNoteDB,
  opts: IndexerOptions = {},
  onProgress?: (done: number, total: number) => void,
  shouldStop: () => boolean = () => false,
): Promise<{ read: number; failed: number }> {
  const extract = opts.extract ?? extractText;
  const online = opts.online ?? (() => navigator.onLine);
  const now = opts.now ?? (() => new Date());
  const have = new Set(await db.extracted.toCollection().primaryKeys());
  const todo = (await db.blobs.toArray()).filter((b) => !have.has(b.id) && canExtract(b.name));
  let read = 0, failed = 0, i = 0;
  for (const b of todo) {
    if (shouldStop()) break;
    onProgress?.(i++, todo.length);
    if (isOcrName(b.name) && !online()) continue;
    try {
      const r = await extract(b.blob, b.name);
      await db.extracted.put({ id: b.id, pageId: b.pageId, name: b.name, text: r?.text ?? '', method: r?.method ?? 'none', at: now().toISOString() });
      read++;
    } catch {
      failed++;
    }
    await new Promise((res) => setTimeout(res, 0)); // let the screen breathe between files
  }
  onProgress?.(todo.length, todo.length);
  return { read, failed };
}
