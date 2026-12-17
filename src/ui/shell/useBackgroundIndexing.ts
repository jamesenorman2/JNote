import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Workspace } from '../../auth/session';
import type { SyncStatus } from '../../sync/engine';
import { indexAttachments } from '../../search/indexer';
import { prefetchDocuments } from '../../search/prefetch';

/** Quiet background work that makes search cover attachments. */
export function useBackgroundIndexing(ws: Workspace, status: SyncStatus): void {
  // Once the first sync has settled, fetch the documents pages refer to (made on other devices), so search covers them too.
  const settled = status.state === 'idle' && !status.loading;
  const prefetched = useRef(false);
  useEffect(() => {
    if (!settled || prefetched.current) return;
    let stop = false;
    const run = async () => {
      if (stop || !navigator.onLine) return;
      try {
        await prefetchDocuments(ws.db, ws.attachments, {
          shouldStop: () => stop,
          onProgress: (done, total) => ws.search.setBackground(done < total ? `Fetching attached documents for search: ${done} of ${total}` : undefined),
        });
        if (!stop) prefetched.current = true; // an interrupted run starts again the next time sync settles
      } catch { /* try again next launch */ } finally {
        ws.search.setBackground(undefined);
      }
    };
    const t = setTimeout(() => void run(), 8000);
    return () => { stop = true; clearTimeout(t); };
  }, [ws, settled]);

  // Read the text of attachments on this device (PDF, Office, pictures) so search can find it.
  const blobCount = useLiveQuery(() => ws.db.blobs.count(), [ws]);
  useEffect(() => {
    if (!blobCount) return;
    let stop = false;
    const t = setTimeout(() => void indexAttachments(ws.db, {}, undefined, () => stop).catch(() => {}), 4000);
    return () => { stop = true; clearTimeout(t); };
  }, [ws, blobCount]);
}
