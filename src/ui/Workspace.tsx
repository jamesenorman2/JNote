import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Session, Workspace } from '../auth/session';
import { resolveNav, type Nav } from '../model/nav';
import { indexNodes, pathTo, roleOf } from '../model/tree';
import type { SyncStatus } from '../sync/engine';
import { PageEditor } from './PageEditor';
import { ImportView } from './ImportView';
import { FindView } from './FindView';
import { BinView } from './BinView';
import { HistoryView } from './HistoryView';
import { MoveDialog } from './MoveDialog';
import { CaptureHelp } from './CaptureHelp';
import { AskView } from './AskView';
import { AiPageView } from './AiPageView';
import { ShareView } from './ShareView';
import { printPages, type PrintablePage } from '../export/print';
import { indexAttachments } from '../search/indexer';

const NAV_KEY = 'jnote.nav';

function followAliases(nav: Nav, aliases: Record<string, string>): Nav {
  const f = (id?: string) => {
    let cur = id;
    for (let i = 0; cur && aliases[cur] && i < 5; i++) cur = aliases[cur];
    return cur;
  };
  return { nb: f(nav.nb), trail: nav.trail.map((t) => f(t)!), sec: f(nav.sec), page: f(nav.page) };
}
const loadNav = (): Nav => {
  try {
    return { trail: [], ...(JSON.parse(localStorage.getItem(NAV_KEY) ?? '{}') as Partial<Nav>) };
  } catch {
    return { trail: [] };
  }
};

function useSyncStatus(ws: Workspace): SyncStatus {
  return useSyncExternalStore(
    (cb) => ws.engine.subscribe(cb),
    () => ws.engine.status,
  );
}

function SyncBadge({ status, onSignIn }: { status: SyncStatus; onSignIn: () => void }) {
  const { state, pending, loading } = status;
  if (state === 'auth')
    return (
      <button className="badge warn" onClick={onSignIn}>
        Sign in to sync{pending ? ` · ${pending} waiting` : ''}
      </button>
    );
  if (state === 'offline') return <span className="badge warn">Offline{pending ? ` · ${pending} waiting` : ''}</span>;
  if (state === 'error') return <span className="badge bad" title={status.message}>Sync problem</span>;
  if (loading > 0) return <span className="badge">Downloading {loading} page{loading === 1 ? '' : 's'}…</span>;
  if (state === 'syncing' || pending > 0) return <span className="badge">Saving…</span>;
  return <span className="badge ok">Synced ✓</span>;
}

export function WorkspaceView({ ws, session, onSignOut }: { ws: Workspace; session: Session; onSignOut: () => void }) {
  const status = useSyncStatus(ws);
  const nodes = useLiveQuery(() => ws.db.nodes.toArray(), [ws]);
  const [nav, setNav] = useState<Nav>(loadNav);
  const [importing, setImporting] = useState(false);
  const [showBin, setShowBin] = useState(false);
  const [moving, setMoving] = useState(false);
  const [showCapture, setShowCapture] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [askStarted, setAskStarted] = useState(false); // once opened it stays mounted (hidden) so the conversation survives closing
  const [aiFor, setAiFor] = useState<string | null>(null);
  const [sharing, setSharing] = useState<'page' | 'section' | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [find, setFind] = useState<{ tab?: 'search' | 'tags' | 'todos'; tag?: string } | null>(null);
  const [mobilePane, setMobilePane] = useState<'pages' | 'editor'>('pages');

  const aliases = useLiveQuery(() => ws.db.aliases(), [ws]);
  const ix = useMemo(() => indexNodes(nodes ?? [], ws.rootId), [nodes, ws.rootId]);
  // A notebook/section/page created offline gets its real id after syncing; keep the selection on it.
  const current = useMemo(() => followAliases(nav, aliases ?? {}), [nav, aliases]);
  const r = useMemo(() => resolveNav(ix, current), [ix, current]);

  useEffect(() => localStorage.setItem(NAV_KEY, JSON.stringify(nav)), [nav]);

  // Quietly read the text of attachments on this device (PDF, Office, pictures) so search can find it.
  const blobCount = useLiveQuery(() => ws.db.blobs.count(), [ws]);
  useEffect(() => {
    if (!blobCount) return;
    let stop = false;
    const t = setTimeout(() => void indexAttachments(ws.db, {}, undefined, () => stop).catch(() => {}), 4000);
    return () => { stop = true; clearTimeout(t); };
  }, [ws, blobCount]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFind({ tab: 'search' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectedPageRow = r.pages.find((p) => p.node.id === r.page?.id);
  const ask = (label: string, initial = '') => prompt(label, initial)?.trim() || null;

  async function addNotebook() {
    const name = ask('Notebook name');
    if (!name) return;
    const id = await ws.repo.createNotebook(name);
    setNav({ nb: id, trail: [] });
  }
  async function addFolder(role: 'section' | 'group') {
    if (!r.container) return;
    const name = ask(role === 'section' ? 'Section name' : 'Section group name');
    if (!name) return;
    const id = await ws.repo.createFolder(r.container.id, name, role);
    setNav({ nb: r.notebook!.id, trail: r.trail.map((t) => t.id).concat(role === 'group' ? [id] : []), sec: role === 'section' ? id : undefined });
  }
  async function addPage() {
    if (!r.section) return;
    const id = await ws.repo.createPage(r.section.id);
    setNav({ nb: r.notebook!.id, trail: r.trail.map((t) => t.id), sec: r.section.id, page: id });
    setMobilePane('editor');
  }
  async function rename(id: string, current: string) {
    const name = ask('New name', current);
    if (name) await ws.repo.renameFolder(id, name);
  }
  async function remove(id: string, what: string, name: string) {
    if (!confirm(`Delete ${what} "${name}"? It moves to the Bin, where it can be restored.`)) return;
    await ws.repo.deleteNode(id);
  }

  async function openPage(pageNodeId: string) {
    // Read the folders fresh: the page may have just been created or moved, so the on-screen index can be out of date.
    const fresh = indexNodes(await ws.db.nodes.toArray(), ws.rootId);
    const id = await ws.db.currentId(pageNodeId);
    const path = pathTo(fresh, id);
    if (path.length < 2) return;
    const groups = path.slice(1, -2).filter((n) => roleOf(fresh, n) === 'group').map((n) => n.id);
    setNav({ nb: path[0].id, trail: groups, sec: path[path.length - 2].id, page: id });
    setMobilePane('editor');
    setFind(null);
    setAskOpen(false);
  }

  /** The pages of the current page or section, in order, ready to print or share. */
  async function collect(scope: 'page' | 'section'): Promise<PrintablePage[]> {
    const rows = scope === 'page' ? r.pages.filter((p) => p.node.id === r.page?.id) : r.pages;
    const out: PrintablePage[] = [];
    for (const { node, level } of rows) {
      const body = (await ws.db.bodies.get(node.id))?.body;
      if (body === undefined) continue; // not downloaded yet
      out.push({ title: node.meta?.title ?? node.name, tags: node.meta?.tags ?? [], body, sectionId: node.parentId, level });
    }
    return out;
  }

  /** Print one page, or every page of the section in order. */
  async function print(scope: 'page' | 'section') {
    const out = await collect(scope);
    if (!out.length) return alert('Nothing to print yet. The pages may still be downloading.');
    await printPages(out, (path, sectionId) => ws.attachments.get(path, sectionId));
  }

  if (!nodes) return <div className="shell"><p className="muted pad">Opening your notes…</p></div>;

  const pageActions = (action: 'up' | 'down' | 'indent' | 'outdent') => r.page && ws.repo.reorderPage(r.page.id, action);

  return (
    <div className="shell workspace">
      <header>
        <span className="brand">JNote</span>
        <select
          aria-label="Notebook"
          value={r.notebook?.id ?? ''}
          onChange={(e) => setNav({ nb: e.target.value, trail: [] })}
          disabled={r.notebooks.length === 0}
        >
          {r.notebooks.length === 0 && <option value="">No notebooks yet</option>}
          {r.notebooks.map((n) => (
            <option key={n.id} value={n.id}>{n.name}</option>
          ))}
        </select>
        <button className="ghost" title="New notebook" onClick={addNotebook}>＋ Notebook</button>
        {r.notebook && (
          <>
            <button className="ghost" title="Rename notebook" onClick={() => rename(r.notebook!.id, r.notebook!.name)}>✎︎</button>
            <button className="ghost" title="Delete notebook" onClick={() => remove(r.notebook!.id, 'notebook', r.notebook!.name)}>✕</button>
          </>
        )}
        <span className="grow" />
        <SyncBadge status={status} onSignIn={() => session.auth.signIn().then(() => ws.engine.sync()).catch(() => {})} />
        <button className="ghost" title="Today's daily note" onClick={() => void ws.repo.openDaily().then((id) => openPage(id))}>Today</button>
        <button className="ghost" title="Search (Ctrl+K)" onClick={() => setFind({ tab: 'search' })}>Search</button>
        <button className="ghost" title="Tags and to-dos" onClick={() => setFind({ tab: 'tags' })}>Tags</button>
        <button className="ghost" title="Ask questions about your notes" onClick={() => { setAskStarted(true); setAskOpen(true); }}>Ask</button>
        <button className="ghost" title="Deleted pages and sections" onClick={() => setShowBin(true)}>Bin</button>
        <button className="ghost" title="Capture from the web, phone or email" onClick={() => setShowCapture(true)}>Capture</button>
        <button className="ghost" onClick={() => setImporting(true)}>Import</button>
        <button className="ghost" onClick={onSignOut}>Sign out</button>
      </header>

      {find && (
        <div className="overlay">
          <FindView ws={ws} drive={session.drive} initialTab={find.tab} initialTag={find.tag} onOpen={(id) => void openPage(id)} onClose={() => setFind(null)} />
        </div>
      )}

      {askStarted && (
        <div className="overlay" hidden={!askOpen}>
          <AskView ws={ws} session={session} onOpen={(id) => void openPage(id)} onClose={() => setAskOpen(false)} />
        </div>
      )}

      {sharing && (
        <div className="overlay">
          <ShareView
            ws={ws}
            title={sharing === 'page' ? (r.page?.meta?.title ?? r.page?.name ?? 'Page') : (r.section?.name ?? 'Section')}
            what={sharing}
            collect={() => collect(sharing)}
            onClose={() => setSharing(null)}
          />
        </div>
      )}

      {aiFor && (
        <div className="overlay">
          <AiPageView ws={ws} session={session} pageNodeId={aiFor} onClose={() => setAiFor(null)} />
        </div>
      )}

      {showCapture && (
        <div className="overlay">
          <CaptureHelp onClose={() => setShowCapture(false)} />
        </div>
      )}

      {moving && r.page && (
        <MoveDialog
          ix={ix}
          currentFolderId={r.page.parentId}
          onClose={() => setMoving(false)}
          onPick={async (folderId) => {
            const id = r.page!.id;
            setMoving(false);
            await ws.repo.movePage(id, folderId);
            await openPage(id);
          }}
        />
      )}

      {historyFor && (
        <div className="overlay">
          <HistoryView ws={ws} pageId={historyFor} onClose={() => setHistoryFor(null)} />
        </div>
      )}

      {showBin && (
        <div className="overlay">
          <BinView ws={ws} onClose={() => setShowBin(false)} />
        </div>
      )}

      {importing && (
        <div className="overlay">
          <ImportView ws={ws} session={session} onClose={() => setImporting(false)} onOpen={(id) => { setImporting(false); void openPage(id); }} />
        </div>
      )}

      {status.notices.length > 0 && (
        <div className="notices" role="status">
          {status.notices.map((n, i) => <p key={i}>{n}</p>)}
          <button className="ghost" onClick={() => ws.engine.dismissNotices()}>Dismiss</button>
        </div>
      )}

      {!r.notebook ? (
        <main className="empty">
          <h2>Welcome to JNote</h2>
          <p className="muted">{status.state === 'syncing' || status.loading ? 'Reading your Drive folder…' : 'No notebooks yet. Create your first one.'}</p>
          <button onClick={addNotebook}>Create a notebook</button>
        </main>
      ) : (
        <>
          <nav className="tabs" aria-label="Sections">
            {r.trail.length > 0 && (
              <button className="tab up" onClick={() => setNav({ nb: r.notebook!.id, trail: r.trail.slice(0, -1).map((t) => t.id) })}>
                ‹ {r.trail[r.trail.length - 1].name}
              </button>
            )}
            {r.tabs.map((t) => {
              const active = t.role === 'section' && r.section?.id === t.node.id;
              return (
                <button
                  key={t.loose ? 'loose' : t.node.id}
                  className={`tab${active ? ' active' : ''}`}
                  onClick={() =>
                    t.role === 'group'
                      ? setNav({ nb: r.notebook!.id, trail: [...r.trail.map((x) => x.id), t.node.id] })
                      : setNav({ nb: r.notebook!.id, trail: r.trail.map((x) => x.id), sec: t.node.id })
                  }
                  onDoubleClick={() => !t.loose && rename(t.node.id, t.node.name)}
                  title={t.loose ? 'Pages not in a section' : t.node.name}
                >
                  {t.role === 'group' ? '▸ ' : ''}{t.loose ? 'Unsorted' : t.node.name}
                </button>
              );
            })}
            <button className="tab add" title="New section" onClick={() => addFolder('section')}>＋ Section</button>
            <button className="tab add" title="New section group" onClick={() => addFolder('group')}>＋ Group</button>
            {r.section && !r.tabs.find((t) => t.node.id === r.section!.id)?.loose && (
              <>
                <button className="tab add" title="Rename section" onClick={() => rename(r.section!.id, r.section!.name)}>✎︎</button>
                <button className="tab add" title="Print section (choose Save as PDF for a PDF)" onClick={() => void print('section')}>🖨 Section</button>
                <button className="tab add" title="Share a read-only copy of this section by link" onClick={() => setSharing('section')}>🔗 Section</button>
                <button className="tab add" title="Delete section" onClick={() => remove(r.section!.id, 'section', r.section!.name)}>✕</button>
              </>
            )}
          </nav>

          <div className={`body pane-${mobilePane}`}>
            <aside className="pages" aria-label="Pages">
              <button className="add-page" onClick={addPage} disabled={!r.section}>＋ Add page</button>
              {!r.section && <p className="muted pad">Create a section first, then add pages to it.</p>}
              {r.page && selectedPageRow && (
                <div className="page-actions" role="toolbar" aria-label="Page actions">
                  <button title="Move up" onClick={() => pageActions('up')}>↑</button>
                  <button title="Move down" onClick={() => pageActions('down')}>↓</button>
                  <button title="Make subpage" onClick={() => pageActions('indent')}>⇥</button>
                  <button title="Promote to page" onClick={() => pageActions('outdent')}>⇤</button>
                  <button title="Print or save as PDF" onClick={() => void print('page')}>🖨</button>
                  <button title="Move page to another section" onClick={() => setMoving(true)}>⇄</button>
                  <button title="Share a read-only copy by link" onClick={() => setSharing('page')}>🔗</button>
                  <button title="AI: tidy, summarise, action items, tags" onClick={() => setAiFor(r.page!.id)}>✨</button>
                  <button title="Page history" onClick={() => setHistoryFor(r.page!.id)}>🕘</button>
                  <button title="Delete page" onClick={() => remove(r.page!.id, 'page', r.page!.meta?.title ?? r.page!.name)}>✕</button>
                </div>
              )}
              <ul>
                {r.pages.map(({ node, level }) => (
                  <li key={node.id}>
                    <button
                      className={`page-row${node.id === r.page?.id ? ' active' : ''}`}
                      style={{ paddingLeft: 12 + level * 16 }}
                      onClick={() => {
                        setNav({ nb: r.notebook!.id, trail: r.trail.map((x) => x.id), sec: r.section!.id, page: node.id });
                        setMobilePane('editor');
                      }}
                    >
                      {node.meta?.title ?? node.name}
                      {node.dirty === 'create' || node.dirty === 'update' ? <span className="dot" title="Not synced yet" /> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
            <main className="editor">
              <button className="back" onClick={() => setMobilePane('pages')}>‹ Pages</button>
              {r.page ? <PageEditor ws={ws} pageId={r.page.id} /> : <div className="editor-empty muted">{r.section ? 'No pages yet. Add one to start writing.' : 'Create a section to begin.'}</div>}
            </main>
          </div>
        </>
      )}
    </div>
  );
}
