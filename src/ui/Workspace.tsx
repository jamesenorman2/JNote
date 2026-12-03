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
import { Menu } from './Menu';
import { dialogs } from './dialogs';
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
  useEffect(() => session.auth.preload(), [session]);
  // A silent token refresh needs a popup, which the browser only allows from a click or key press:
  // when sync is waiting for sign-in, the next interaction anywhere retries it, so no badge click is needed.
  const needsAuth = status.state === 'auth';
  useEffect(() => {
    if (!needsAuth) return;
    let tried = false;
    const retry = () => {
      if (tried) return;
      tried = true;
      session.auth.signIn().then(() => ws.engine.sync()).catch(() => {});
    };
    window.addEventListener('pointerdown', retry, { once: true, capture: true });
    window.addEventListener('keydown', retry, { once: true, capture: true });
    return () => {
      window.removeEventListener('pointerdown', retry, true);
      window.removeEventListener('keydown', retry, true);
    };
  }, [needsAuth, session, ws]);
  const nodes = useLiveQuery(() => ws.db.nodes.toArray(), [ws]);
  const [nav, setNav] = useState<Nav>(loadNav);
  const [importing, setImporting] = useState(false);
  const [showBin, setShowBin] = useState(false);
  const [moving, setMoving] = useState(false);
  const [showCapture, setShowCapture] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [askStarted, setAskStarted] = useState(false); // once opened it stays mounted (hidden) so the conversation survives closing
  const [aiFor, setAiFor] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: { id: string; pos: 'before' | 'after' }; tab?: string }>();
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
  /** A required line of text: cancelling or leaving it empty both mean "do nothing". */
  const ask = async (label: string, initial = '', ok = 'OK') => (await dialogs.ask(label, initial, ok)) || null;

  async function addNotebook() {
    const name = await ask('Name the new notebook', '', 'Create');
    if (!name) return;
    const id = await ws.repo.createNotebook(name);
    setNav({ nb: id, trail: [] });
  }
  async function addFolder(role: 'section' | 'group') {
    if (!r.container) return;
    const name = await ask(role === 'section' ? 'Name the new section' : 'Name the new section group', '', 'Create');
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
    const name = await ask('Rename to', current, 'Rename');
    if (name) await ws.repo.renameFolder(id, name);
  }
  async function remove(id: string, what: string, name: string) {
    if (!(await dialogs.confirm(`Delete ${what} “${name}”? It moves to the Bin, where it can be restored.`, { okLabel: 'Delete', danger: true }))) return;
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
  async function collect(scope: 'page' | 'section'): Promise<{ pages: PrintablePage[]; missing: number }> {
    const rows = scope === 'page' ? r.pages.filter((p) => p.node.id === r.page?.id) : r.pages;
    const out: PrintablePage[] = [];
    let missing = 0;
    for (const { node, level } of rows) {
      const body = (await ws.db.bodies.get(node.id))?.body;
      if (body === undefined) { missing++; continue; } // not downloaded yet
      out.push({ title: node.meta?.title ?? node.name, tags: node.meta?.tags ?? [], body, sectionId: node.parentId, level });
    }
    return { pages: out, missing };
  }

  /** Print one page, or every page of the section in order. */
  async function print(scope: 'page' | 'section') {
    const { pages: out, missing } = await collect(scope);
    if (!out.length) return dialogs.notify('Nothing to print yet. The pages may still be downloading.');
    if (missing && !(await dialogs.confirm(`${missing} page(s) have not finished downloading and will be left out. Print the rest?`, { okLabel: 'Print' }))) return;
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
        <button className="ghost" title="New notebook" onClick={addNotebook}>＋<span className="long"> Notebook</span></button>
        <span className="grow" />
        <SyncBadge status={status} onSignIn={() => session.auth.signIn().then(() => ws.engine.sync()).catch(() => {})} />
        <button className="ghost long-phone" title="Today's daily note" onClick={() => void ws.repo.openDaily().then((id) => openPage(id))}>Today</button>
        <button className="ghost" title="Search all pages (Ctrl+K)" onClick={() => setFind({ tab: 'search' })}>Search</button>
        <button className="ghost" title="Ask questions about your notes" onClick={() => { setAskStarted(true); setAskOpen(true); }}>Ask</button>
        <Menu
          label="More"
          items={[
            { label: "Today's note", onClick: () => void ws.repo.openDaily().then((id) => openPage(id)) },
            { label: 'Tags and to-dos', onClick: () => setFind({ tab: 'tags' }) },
            { label: 'Bin (deleted items)', onClick: () => setShowBin(true) },
            { label: 'Capture from web, phone or email', onClick: () => setShowCapture(true) },
            { label: 'Import from OneNote', onClick: () => setImporting(true) },
            'sep',
            { label: 'Rename notebook', onClick: () => r.notebook && void rename(r.notebook.id, r.notebook.name), disabled: !r.notebook },
            { label: 'Delete notebook…', danger: true, onClick: () => r.notebook && void remove(r.notebook.id, 'notebook', r.notebook.name), disabled: !r.notebook },
            'sep',
            { label: 'Sign out', onClick: onSignOut },
          ]}
        />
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

      {!r.notebook || (r.notebooks.every((n) => n.name === 'Inbox' || n.name === 'Daily') && r.tabs.length === 0) ? (
        <main className="empty">
          <h2>Welcome to JNote</h2>
          {status.state === 'syncing' || status.loading ? (
            <p className="muted">Reading your Drive folder…</p>
          ) : (
            <>
              <p>Notes are organised like a paper binder:</p>
              <ol className="steps">
                <li><strong>Notebook</strong>, one per subject area, such as Work or Home</li>
                <li><strong>Section</strong>, a tab inside it, such as a project</li>
                <li><strong>Page</strong>, where you write</li>
              </ol>
              <button onClick={addNotebook}>Create your first notebook</button>
              <p className="muted">Coming from OneNote? Use More ▾ then Import from OneNote.</p>
            </>
          )}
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
                  className={`tab${active ? ' active' : ''}${drag?.tab === t.node.id ? ' drop' : ''}`}
                  onDragOver={(e) => {
                    if (!drag || t.loose || t.role !== 'section' || t.node.id === r.section?.id) return;
                    e.preventDefault();
                    if (drag.tab !== t.node.id) setDrag({ ...drag, tab: t.node.id, over: undefined });
                  }}
                  onDragLeave={() => drag?.tab === t.node.id && setDrag({ ...drag, tab: undefined })}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = drag?.id;
                    setDrag(undefined);
                    if (id) void ws.repo.movePage(id, t.node.id).then(() => openPage(id)).catch((err: Error) => dialogs.notify(err.message));
                  }}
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
            <Menu
              label="Section"
              className="tab add"
              title="Rename, print, share or delete this section; or add a section group"
              items={[
                { label: 'New section group', onClick: () => addFolder('group') },
                'sep',
                { label: 'Rename section', onClick: () => r.section && void rename(r.section.id, r.section.name), disabled: !r.section || !!r.tabs.find((t) => t.node.id === r.section!.id)?.loose },
                { label: 'Print section or save as PDF', onClick: () => void print('section'), disabled: !r.section },
                { label: 'Share section as a link', onClick: () => setSharing('section'), disabled: !r.section },
                'sep',
                { label: 'Delete section…', danger: true, onClick: () => r.section && void remove(r.section.id, 'section', r.section.name), disabled: !r.section || !!r.tabs.find((t) => t.node.id === r.section!.id)?.loose },
              ]}
            />
          </nav>

          <div className={`body pane-${mobilePane}`}>
            <aside className="pages" aria-label="Pages">
              {r.section && <button className="add-page" onClick={addPage}>＋ Add page</button>}
              {!r.section && <p className="muted pad">Pages live inside sections.</p>}
              <ul>
                {r.pages.map(({ node, level }) => (
                  <li
                    key={node.id}
                    draggable
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.meta?.title ?? node.name); setDrag({ id: node.id }); }}
                    onDragEnd={() => setDrag(undefined)}
                    onDragOver={(e) => {
                      if (!drag || drag.id === node.id) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      const pos = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
                      if (drag.over?.id !== node.id || drag.over.pos !== pos) setDrag({ ...drag, over: { id: node.id, pos }, tab: undefined });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drag?.over) void ws.repo.placePage(drag.id, drag.over.id, drag.over.pos).catch((err: Error) => dialogs.notify(err.message));
                      setDrag(undefined);
                    }}
                    className={drag?.over?.id === node.id ? `drop-${drag.over.pos}` : undefined}
                  >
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
              <div className="pagebar">
                <button className="back" onClick={() => setMobilePane('pages')}>‹ Pages</button>
                <span className="grow" />
                {r.page && selectedPageRow && (
                  <>
                    <button className="ghost" title="AI: tidy, summarise, action items, tags" onClick={() => setAiFor(r.page!.id)}>AI</button>
                    <button className="ghost" title="Make a read-only link to this page" onClick={() => setSharing('page')}>Share</button>
                    <Menu
                      label="Page"
                      title="Order, move, print, history, delete"
                      items={[
                        { label: 'Move up in list', onClick: () => pageActions('up') },
                        { label: 'Move down in list', onClick: () => pageActions('down') },
                        { label: 'Make subpage of the page above', onClick: () => pageActions('indent') },
                        { label: 'Promote to a full page', onClick: () => pageActions('outdent') },
                        { label: 'Move to another section…', onClick: () => setMoving(true) },
                        'sep',
                        { label: 'Print or save as PDF', onClick: () => void print('page') },
                        { label: 'Page history and restore', onClick: () => setHistoryFor(r.page!.id) },
                        'sep',
                        { label: 'Delete page…', danger: true, onClick: () => remove(r.page!.id, 'page', r.page!.meta?.title ?? r.page!.name) },
                      ]}
                    />
                  </>
                )}
              </div>
              {r.page ? (
                <PageEditor ws={ws} pageId={r.page.id} />
              ) : (
                <div className="editor-empty">
                  {r.section ? (
                    <>
                      <p>This section has no pages yet.</p>
                      <button onClick={addPage}>＋ Add the first page</button>
                    </>
                  ) : (
                    <>
                      <p>This notebook has no sections yet. A section is a tab that holds pages.</p>
                      <button onClick={() => addFolder('section')}>＋ Add a section</button>
                    </>
                  )}
                </div>
              )}
            </main>
          </div>
        </>
      )}
    </div>
  );
}
