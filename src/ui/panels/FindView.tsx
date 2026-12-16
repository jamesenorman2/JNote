import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Workspace } from '../../auth/session';
import type { DriveApi } from '../../drive/client';
import { openTodos, searchAttachmentsOnDrive, tagSummary, type RemoteHit, type SearchDoc } from '../../search';

type Tab = 'search' | 'tags' | 'todos';

export function FindView({ ws, drive, initialTab = 'search', initialTag, onOpen, onClose }: {
  ws: Workspace; drive: DriveApi; initialTab?: Tab; initialTag?: string; onOpen: (pageNodeId: string) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState('');
  const [tag, setTag] = useState(initialTag ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [tab]);

  // The index lives for as long as the app is open, so this opens instantly and re-runs as pages change or finish indexing.
  const version = useSyncExternalStore(ws.search.subscribe, ws.search.snapshot);
  const status = ws.search.status;
  const docs = useMemo(() => ws.search.docs, [ws, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const folders = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of docs) {
      const parts = d.where.split(' / ');
      d.folderIds.forEach((id, i) => m.set(id, parts.slice(0, i + 1).join(' / ')));
    }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  }, [docs]);
  const tags = useMemo(() => tagSummary(docs), [docs]);
  const hits = useMemo(
    () => ws.search.search(q, { folderId: folder || undefined, tag: tag || undefined }, 200),
    [ws, version, q, folder, tag], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // To-dos need the raw text, so they are read only when that tab is opened.
  const [todos, setTodos] = useState<ReturnType<typeof openTodos>>([]);
  useEffect(() => {
    if (tab !== 'todos') return;
    let live = true;
    void (async () => {
      const [nodes, bodies] = await Promise.all([ws.db.nodes.toArray(), ws.db.bodies.toArray()]);
      if (live) setTodos(openTodos(nodes, new Map(bodies.map((b) => [b.id, b])), ws.rootId));
    })();
    return () => { live = false; };
  }, [tab, ws, version]);

  // Attached files read on this device but not yet searchable.
  const [pendingFiles, setPendingFiles] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all([ws.db.blobs.count(), ws.db.extracted.count()]).then(([b, e]) => live && setPendingFiles(Math.max(0, b - e)));
    return () => { live = false; };
  }, [ws, version]);

  const [remote, setRemote] = useState<RemoteHit[]>([]);
  useEffect(() => {
    setRemote([]);
    const term = q.trim();
    if (term.length < 3 || !navigator.onLine) return;
    let live = true;
    const t = setTimeout(() => {
      searchAttachmentsOnDrive(drive, term, ws.search.docs).then((r) => live && setRemote(r), () => {});
    }, 600);
    return () => { live = false; clearTimeout(t); };
  }, [q, drive, ws]);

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
              {t === 'search' ? 'Search' : t === 'tags' ? 'Tags' : `To-dos${tab === 'todos' ? ` (${todos.length})` : ''}`}
            </button>
          ))}
        </div>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>

      {tab === 'search' && (
        <>
          <input ref={input} className="searchbox" type="search" placeholder="Search everything" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" autoComplete="off" spellCheck={false} />
          <div className="filters">
            <select aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">Everywhere</option>
              {folders.map(([id, path]) => <option key={id} value={id}>{path}</option>)}
            </select>
            <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">Any tag</option>
              {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag} ({t.docs.length})</option>)}
            </select>
          </div>
          <p className="muted">
            {q.trim() ? `${hits.length}${hits.length >= 200 ? '+' : ''} result(s)` : 'Most recently edited'}
            {!status.ready && ` · still indexing, ${status.indexed} of ${status.total} pages ready`}
          </p>
          <ul className="plain">{hits.map((h) => row(h.doc, h.snippet))}</ul>
          {(() => {
            const seen = new Set(hits.map((h) => h.doc.id));
            const extra = remote.filter((r) => !seen.has(r.doc.id) && (!folder || r.doc.folderIds.includes(folder)) && (!tag || r.doc.tags.includes(tag)));
            return extra.length > 0 && (
              <>
                <p className="muted">Also found inside attachments (searched by Google Drive):</p>
                <ul className="plain">{extra.map((r) => row(r.doc, `Attachment: ${r.fileName}`))}</ul>
              </>
            );
          })()}
          {ws.search.background && <p className="muted">{ws.search.background}</p>}
          {pendingFiles > 0 && <p className="muted">{pendingFiles} attached file(s) on this device are still being read for search.</p>}
        </>
      )}

      {tab === 'tags' && (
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

      {tab === 'todos' && (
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
