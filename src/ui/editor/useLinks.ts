import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Session, Workspace } from '../../auth/session';
import type { SyncStatus } from '../../sync/engine';
import { refreshHandbook, savedHandbook } from '../../links/handbook';
import { LinkMatcher, type HandbookIndex, type Links } from '../../links/match';
import { relatedNotes } from '../../links/related';

/** The handbook's list of pages and documents: from this device at once, then a newer one from Drive if there is one. */
export function useHandbook(ws: Workspace, session: Session, status: SyncStatus): LinkMatcher | undefined {
  const [index, setIndex] = useState<HandbookIndex>();
  useEffect(() => { void savedHandbook(ws.db).then((i) => i && setIndex((cur) => cur ?? i)).catch(() => {}); }, [ws]);
  const settled = status.state === 'idle' && !status.loading;
  useEffect(() => {
    if (!settled || !navigator.onLine) return;
    const t = setTimeout(() => void refreshHandbook(ws.db, session.drive, ws.rootId).then((i) => i && setIndex(i)).catch(() => {}), 1500);
    return () => clearTimeout(t);
  }, [ws, session, settled]);
  return useMemo(() => index && new LinkMatcher(index), [index]);
}

export interface NoteLinks extends Links {
  notes: Array<{ id: string; title: string; where: string; from?: boolean }>;
}

/** Everything linked to one note. Worked out shortly after it opens or stops changing, never while typing. */
export function useNoteLinks(ws: Workspace, matcher: LinkMatcher | undefined, pageId: string): NoteLinks | undefined {
  const rec = useLiveQuery(async () => {
    const [node, body] = await Promise.all([ws.db.nodes.get(pageId), ws.db.bodies.get(pageId)]);
    return node && body ? { title: node.meta?.title ?? node.name, tags: node.meta?.tags ?? [], metaId: node.meta?.id, body: body.body } : undefined;
  }, [ws, pageId]);
  const searchReady = useSyncExternalStore(ws.search.subscribe, () => ws.search.status.ready);
  const [links, setLinks] = useState<{ for: string; links: NoteLinks }>();
  useEffect(() => {
    if (!rec) return;
    let live = true;
    const t = setTimeout(() => void (async () => {
      const found = matcher?.links(rec) ?? { pages: [], docs: [], tools: [] };
      const docs = ws.search.docs;
      const self = docs.find((d) => d.id === pageId);
      // Notes that link to this one come first.
      const pointing = rec.metaId ? ((await ws.db.bodies.filter((b) => b.id !== pageId && b.body.includes(`?p=${rec.metaId}`)).primaryKeys()) as string[]) : [];
      const from = docs.filter((d) => pointing.includes(d.id)).slice(0, 6).map((d) => ({ id: d.id, title: d.title, where: d.where, from: true }));
      const related = (self ? relatedNotes(self, (q) => ws.search.search(q, {}, 40)) : []).filter((d) => !pointing.includes(d.id)).map((d) => ({ id: d.id, title: d.title, where: d.where }));
      if (live) setLinks({ for: pageId, links: { ...found, notes: [...from, ...related] } });
    })().catch(() => {}), links?.for === pageId ? 2500 : 250);
    return () => { live = false; clearTimeout(t); };
  }, [ws, matcher, pageId, rec, searchReady]); // eslint-disable-line react-hooks/exhaustive-deps
  return links?.for === pageId ? links.links : undefined;
}
