import { attachmentRefs, parseAttachmentPath } from '../model/attachments';
import type { JNoteDB } from '../store/db';
import { canExtract, isOcrName } from './extract';

const MISSED_KEY = 'prefetch-missed';
const RETRY_AFTER_MS = 24 * 3600 * 1000;

export interface Fetcher {
  get(path: string, sectionId: string): Promise<Blob | undefined>;
}

/**
 * Searching "the whole thing" includes files attached to pages. Files made on another device are not on this one until
 * opened, so this quietly downloads the documents (PDF, Word, Excel, PowerPoint, text) that pages refer to; the indexer
 * then reads their text. Pictures are left alone (reading them is slow and they are rarely searched).
 * A file Drive does not have is not asked for again for a day.
 */
export async function prefetchDocuments(
  db: JNoteDB,
  files: Fetcher,
  opts: { shouldStop?: () => boolean; onProgress?: (done: number, total: number) => void; concurrency?: number; now?: () => number } = {},
): Promise<{ fetched: number; missing: number; total: number }> {
  const stop = opts.shouldStop ?? (() => false);
  const now = opts.now ?? (() => Date.now());
  const have = new Set((await db.blobs.toCollection().primaryKeys()) as string[]);
  const missed = (await db.getKv<Record<string, number>>(MISSED_KEY)) ?? {};

  const parent = new Map<string, string>();
  for (const n of await db.nodes.where('kind').equals('page').toArray()) if (n.dirty !== 'trash') parent.set(n.id, n.parentId);

  const jobs: Array<{ path: string; section: string; key: string }> = [];
  const queued = new Set<string>();
  const ids = [...parent.keys()];
  for (let i = 0; i < ids.length; i += 200) {
    if (stop()) break;
    for (const rec of await db.bodies.bulkGet(ids.slice(i, i + 200))) {
      if (!rec) continue;
      for (const path of attachmentRefs(rec.body)) {
        const ref = parseAttachmentPath(path);
        if (!ref || !canExtract(ref.name) || isOcrName(ref.name)) continue;
        const key = `${ref.pageId}/${ref.name}`;
        if (have.has(key) || queued.has(key) || (missed[key] && now() - missed[key] < RETRY_AFTER_MS)) continue;
        queued.add(key);
        jobs.push({ path, section: parent.get(rec.id)!, key });
      }
    }
    await new Promise((r) => setTimeout(r, 0));
  }

  let fetched = 0, missing = 0, failed = 0, done = 0, next = 0;
  const worker = async () => {
    while (next < jobs.length && !stop()) {
      const job = jobs[next++];
      opts.onProgress?.(done, jobs.length);
      try {
        const blob = await files.get(job.path, job.section);
        if (blob) fetched++;
        else { missing++; missed[job.key] = now(); }
      } catch {
        failed++; // offline or Drive trouble: try again next time, without recording it as missing
      }
      done++;
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 2 }, worker));
  if (missing) await db.setKv(MISSED_KEY, missed);
  opts.onProgress?.(jobs.length, jobs.length);
  void failed;
  return { fetched, missing, total: jobs.length };
}
