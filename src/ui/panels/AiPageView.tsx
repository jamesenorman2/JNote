import { friendlyError } from '../../model/friendly';
import { useEffect, useMemo, useState } from 'react';
import type { Session, Workspace } from '../../auth/session';
import { makeSend } from '../../ai/claude';
import { runTransform, type TransformKind, type TransformResult } from '../../ai/transform';
import { DiffView } from './DiffView';

const LABEL: Record<TransformKind, string> = { tidy: 'Tidy up', summary: 'Summarise', actions: 'Action items', tags: 'Suggest tags' };

export function AiPageView({ ws, session, pageNodeId, onClose }: { ws: Workspace; session: Session; pageNodeId: string; onClose: () => void }) {
  const [page, setPage] = useState<{ nodeId: string; title: string; body: string; tags: string[]; canvas: boolean; knownTags: string[] }>();
  const [running, setRunning] = useState<TransformKind>();
  const [result, setResult] = useState<TransformResult>();
  const [error, setError] = useState<string>();
  const [applied, setApplied] = useState(false);

  useEffect(() => {
    void (async () => {
      const id = await ws.db.currentId(pageNodeId);
      const [node, body, all] = await Promise.all([ws.db.nodes.get(id), ws.db.bodies.get(id), ws.db.nodes.toArray()]);
      if (!node) return setError('That page no longer exists.');
      const knownTags = [...new Set(all.flatMap((n) => n.meta?.tags ?? []))].sort();
      setPage({ nodeId: id, title: node.meta?.title ?? node.name, body: body?.body ?? '', tags: node.meta?.tags ?? [], canvas: node.meta?.layout === 'canvas', knownTags });
    })();
  }, [ws, pageNodeId]);

  const send = useMemo(() => makeSend(session.auth.getToken), [session]);

  async function run(kind: TransformKind) {
    if (!page) return;
    setRunning(kind); setResult(undefined); setError(undefined); setApplied(false);
    try {
      setResult(await runTransform({ send, kind, title: page.title, body: page.body, tags: page.tags, knownTags: page.knownTags }));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setRunning(undefined);
    }
  }

  async function apply() {
    if (!page || !result) return;
    try {
      if (result.body !== undefined) {
        const live = (await ws.db.bodies.get(await ws.db.currentId(page.nodeId)))?.body ?? '';
        if (live !== page.body) return setError('The page changed while you were looking at this. Run it again.');
        await ws.repo.replacePageBody(page.nodeId, result.body);
      }
      if (result.tags) await ws.repo.setPageTags(page.nodeId, result.tags);
      setApplied(true);
    } catch (e) {
      setError(friendlyError(e));
    }
  }

  return (
    <div className="import">
      <header className="import-head">
        <h2>AI: {page?.title ?? 'page'}</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">Claude reads this page and suggests a change. You see exactly what would change and choose whether to apply it. Applying can be undone from the page's history.</p>
      {page?.canvas && <p className="muted">This is a free-form canvas page, so only tag suggestions are available. Switch it to a flow page for the rest.</p>}
      <div className="row">
        {(Object.keys(LABEL) as TransformKind[]).map((k) => (
          <button key={k} disabled={!page || !!running || (page.canvas && k !== 'tags')} onClick={() => void run(k)}>{LABEL[k]}</button>
        ))}
      </div>
      {running && <p className="muted" role="status">Working on “{LABEL[running]}”…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {result?.note && <p className="muted">{result.note}</p>}
      {result?.warnings.map((w) => <p key={w} className="error">{w}</p>)}
      {page && result?.body !== undefined && <DiffView before={page.body} after={result.body} />}
      {page && result?.tags && (
        <p>Tags: {result.tags.map((t) => <span key={t} className={page.tags.includes(t) ? 'tagchip' : 'tagchip new'}>{page.tags.includes(t) ? '' : '+ '}#{t}</span>)}</p>
      )}
      {result && (result.body !== undefined || result.tags) && !applied && (
        <div className="row">
          <button onClick={() => void apply()}>Apply</button>
          <button className="ghost" onClick={() => setResult(undefined)}>Discard</button>
        </div>
      )}
      {applied && <p className="muted">Applied. <button className="ghost" onClick={onClose}>Back to the page</button></p>}
    </div>
  );
}
