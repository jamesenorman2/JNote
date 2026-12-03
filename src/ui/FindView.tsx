import { useEffect, useMemo, useRef, useState } from 'react';
import type { Workspace } from '../auth/session';
import type { DriveApi } from '../drive/client';
import { buildDocs, openTodos, searchAttachmentsOnDrive, SearchIndex, tagSummary, type RemoteHit, type SearchDoc } from '../search';
import type { BodyRec, ExtractedRec, NodeRec } from '../store/db';

type Tab = 'search' | 'tags' | 'todos';

export function FindView({ ws, drive, initialTab = 'search', initialTag, onOpen, onClose }: {
  ws: Workspace; drive: DriveApi; initialTab?: Tab; initialTag?: string; onOpen: (pageNodeId: string) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [data, setData] = useState<{ nodes: NodeRec[]; bodies: Map<string, BodyRec>; extracted: ExtractedRec[]; pendingFiles: number }>();
  const [q, setQ] = useState('');
  const [nb, setNb] = useState('');
  const [sec, setSec] = useState('');
  const [tag, setTag] = useState(initialTag ?? '');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [nodes, bodies, extracted, blobs] = await Promise.all([ws.db.nodes.toArray(), ws.db.bodies.toArray(), ws.db.extracted.toArray(), ws.db.blobs.count()]);
      if (live) setData({ nodes, bodies: new Map(bodies.map((b) => [b.id, b])), extracted, pendingFiles: Math.max(0, blobs - extracted.length) });
    })();
    return () => { live = false; };
  }, [ws]);
  useEffect(() => input.current?.focus(), [tab]);

  const index = useMemo(() => data && new SearchIndex(buildDocs(data.nodes, data.bodies, ws.rootId, data.extracted)), [data, ws.rootId]);
  const docs = index?.docs ?? [];
  const notebooks = useMemo(() => [...new Map(docs.map((d) => [d.notebookId, d.where.split(' / ')[0]])).entries()], [docs]);
  const sections = useMemo(() => [...new Map(docs.filter((d) => !nb || d.notebookId === nb).map((d) => [d.sectionId, d.where])).entries()], [docs, nb]);
  const tags = useMemo(() => tagSummary(docs), [docs]);
  const todos = useMemo(() => (data ? openTodos(data.nodes, data.bodies, ws.rootId) : []), [data, ws.rootId]);
  const [remote, setRemote] = useState<RemoteHit[]>([]);
  useEffect(() => {
    setRemote([]);
    const term = q.trim();
    if (!index || term.length < 3 || !navigator.onLine) return;
    let live = true;
    const t = setTimeout(() => {
      searchAttachmentsOnDrive(drive, term, index.docs).then((r) => live && setRemote(r), () => {});
    }, 600);
    return () => { live = false; clearTimeout(t); };
  }, [q, index, drive]);

  const hits = useMemo(() => index?.search(q, { notebookId: nb || undefined, sectionId: sec || undefined, tag: tag || undefined }) ?? [], [index, q, nb, sec, tag]);

  const row = (d: SearchDoc, snippet?: string) => (
    <li key={d.id}>
      <button className="hit" onClick={() => onOpen(d.id)}>
        <strong>{d.title}</strong>
        <span className="muted"> · {d.where}</span>
        {d.tags.length > 0 && <span className="muted"> · {d.tags.map((t) => `#${t}`).join(' ')}</span>}
        {snippet && <div className="snippet">{snippet}</div>}
      </button>
    </li>
  );

  return (
    <div className="import">
      <header className="import-head">
        <div className="tabsrow" role="tablist">
          {(['search', 'tags', 'todos'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`ghost${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>
              {t === 'search' ? 'Search' : t === 'tags' ? 'Tags' : `To-dos (${todos.length})`}
            </button>
          ))}
        </div>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>

      {!data && <p className="muted">Reading your notes…</p>}

      {data && tab === 'search' && (
        <>
          <input ref={input} className="searchbox" type="search" placeholder="Search all pages" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <div className="filters">
            <select aria-label="Notebook" value={nb} onChange={(e) => { setNb(e.target.value); setSec(''); }}>
              <option value="">All notebooks</option>
              {notebooks.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <select aria-label="Section" value={sec} onChange={(e) => setSec(e.target.value)}>
              <option value="">All sections</option>
              {sections.map(([id, where]) => <option key={id} value={id}>{where}</option>)}
            </select>
            <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">Any tag</option>
              {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag} ({t.docs.length})</option>)}
            </select>
          </div>
          <p className="muted">{q.trim() ? `${hits.length} result(s)` : 'Most recently edited'}</p>
          <ul className="plain">{hits.map((h) => row(h.doc, h.snippet))}</ul>
          {(() => {
            const seen = new Set(hits.map((h) => h.doc.id));
            const extra = remote.filter((r) => !seen.has(r.doc.id) && (!nb || r.doc.notebookId === nb) && (!sec || r.doc.sectionId === sec) && (!tag || r.doc.tags.includes(tag)));
            return extra.length > 0 && (
              <>
                <p className="muted">Also found inside attachments (searched by Google Drive):</p>
                <ul className="plain">{extra.map((r) => row(r.doc, `Attachment: ${r.fileName}`))}</ul>
              </>
            );
          })()}
          {data.pendingFiles > 0 && <p className="muted">{data.pendingFiles} attached file(s) on this device are still being read for search.</p>}
        </>
      )}

      {data && tab === 'tags' && (
        <>
          {tags.length === 0 && <p className="muted">No tags yet. Add tags with the “＋ tag” box above a page.</p>}
          {tags.map((t) => (
            <section key={t.tag}>
              <h3>#{t.tag} <span className="muted">({t.docs.length})</span></h3>
              <ul className="plain">{t.docs.map((d) => row(d))}</ul>
            </section>
          ))}
        </>
      )}

      {data && tab === 'todos' && (
        <>
          {todos.length === 0 && <p className="muted">No open to-dos.</p>}
          <ul className="plain">
            {todos.map((t, i) => (
              <li key={i}>
                <button className="hit" onClick={() => onOpen(t.id)}>
                  ☐ {t.text}
                  <span className="muted"> · {t.title} · {t.where}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
