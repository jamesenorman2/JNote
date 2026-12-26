import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppMark } from './AppMark';
import { APP_NAME } from '../../brand';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Session, Workspace } from '../../auth/session';
import { pagesBelow, resolveNav, type Nav } from '../../model/nav';
import { indexNodes, pagesOf, pathTo } from '../../model/tree';
import type { NodeRec } from '../../store/db';
import { Version } from './Version';
import { SearchBox, type Command, type FolderMatch } from './SearchBox';
import { friendlyError } from '../../model/friendly';
import { SyncBadge, SyncPanel } from '../panels/SyncPanel';
import { toasts } from '../common/toasts';
import { Skeleton } from '../common/Skeleton';
import { FolderTabs } from '../library/FolderTabs';
import { FolderOverview } from '../library/FolderOverview';
import { Crumbs } from '../library/Crumbs';
import { PageList } from '../library/PageList';
import { SettingsPanel } from './SettingsPanel';
import { UndoRedo } from '../editor/UndoRedo';
import { useSettings } from './settings';
import { BOOKMARK_COLORS } from '../../model/colors';
import { Outline } from '../library/Outline';
import type { SyncStatus } from '../../sync/engine';
import { PageEditor } from '../editor/PageEditor';
import { ImportView } from '../panels/ImportView';
import { FindView } from '../panels/FindView';
import { BinView } from '../panels/BinView';
import { TidyView } from '../panels/TidyView';
import { HistoryView } from '../panels/HistoryView';
import { MoveDialog } from '../library/MoveDialog';
import { CaptureHelp } from '../panels/CaptureHelp';
import { AskView } from '../panels/AskView';
import { AiPageView } from '../panels/AiPageView';
import { ShareView } from '../panels/ShareView';
import { Menu, type MenuItem } from '../common/Menu';
import { ContextMenu } from '../common/ContextMenu';
import { dialogs } from '../common/dialogs';
import { printPages, type PrintablePage } from '../../export/print';
import { QuickLists } from '../library/QuickLists';
import { usePageStepping } from '../editor/usePageStepping';
import { useBackButton } from './useBackButton';
import { useBackgroundIndexing } from './useBackgroundIndexing';
import { useSyncGuards } from './useSyncGuards';
import { useHandbook } from '../editor/useLinks';
import { LinkedStrip } from '../editor/LinkedStrip';
import { pageAddress, takeGoto, type Goto } from '../../links/address';

const NAV_KEY = 'jnote.nav2';

function followAliases(nav: Nav, aliases: Record<string, string>): Nav {
  const f = (id?: string) => {
    let cur = id;
    for (let i = 0; cur && aliases[cur] && i < 5; i++) cur = aliases[cur];
    return cur;
  };
  return { open: nav.open.map((t) => f(t)!), folder: f(nav.folder), page: f(nav.page) };
}
const loadNav = (): Nav => {
  try {
    const n = JSON.parse(localStorage.getItem(NAV_KEY) ?? '{}') as Partial<Nav>;
    return { open: Array.isArray(n.open) ? n.open : [], folder: n.folder, page: n.page };
  } catch {
    return { open: [] };
  }
};

/** True while a media query matches (e.g. wide enough for three columns). */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(query); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(query).matches,
  );
}

function useSyncStatus(ws: Workspace): SyncStatus {
  return useSyncExternalStore(
    (cb) => ws.engine.subscribe(cb),
    () => ws.engine.status,
  );
}

export function WorkspaceView({ ws, session, onSignOut }: { ws: Workspace; session: Session; onSignOut: () => void }) {
  const status = useSyncStatus(ws);
  useSyncGuards(ws, session, status);
  const nodes = useLiveQuery(() => ws.db.nodes.toArray(), [ws]);
  const [nav, setNav] = useState<Nav>(loadNav);
  const [importing, setImporting] = useState(false);
  const [showBin, setShowBin] = useState(false);
  const [tidying, setTidying] = useState(false);
  const [moving, setMoving] = useState(false);
  const [showCapture, setShowCapture] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const prefs = useSettings();
  const wide = useMedia('(min-width: 1000px)');
  const threeCols = prefs.threeColumns && wide;
  const signInAgain = () => void session.auth.signIn().then(() => ws.engine.sync()).catch((e: Error) => toasts.error(friendlyError(e)));
  const [askStarted, setAskStarted] = useState(false); // once opened it stays mounted (hidden) so the conversation survives closing
  const [aiFor, setAiFor] = useState<string | null>(null);
  const [sharing, setSharing] = useState<{ folder?: NodeRec } | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [find, setFind] = useState<{ tab?: 'search' | 'tags' | 'todos'; tag?: string } | null>(null);
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem('jnote.side') !== '0');
  const [sideW, setSideW] = useState(() => Math.min(30, Math.max(13, Number(localStorage.getItem('jnote.sideW')) || 17.5)));
  const [resizing, setResizing] = useState(false);
  useEffect(() => { localStorage.setItem('jnote.side', sideOpen ? '1' : '0'); }, [sideOpen]);
  useEffect(() => { localStorage.setItem('jnote.sideW', String(sideW)); }, [sideW]);
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 15;
    setResizing(true);
    const move = (ev: PointerEvent) => setSideW(Math.min(30, Math.max(13, ev.clientX / rem)));
    const up = () => { setResizing(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  // Opened from a link in another tool or note: a page to show, or words to search for.
  const [goto, setGoto] = useState<Goto | null>(takeGoto);
  const [startSearch] = useState(goto && 'search' in goto ? goto.search : undefined);
  const [palette, setPalette] = useState(!!startSearch);
  const [mobilePane, setMobilePane] = useState<'pages' | 'editor'>('pages');

  const aliases = useLiveQuery(() => ws.db.aliases(), [ws]);
  const ix = useMemo(() => indexNodes(nodes ?? [], ws.rootId), [nodes, ws.rootId]);
  // A notebook/section/page created offline gets its real id after syncing; keep the selection on it.
  const current = useMemo(() => followAliases(nav, aliases ?? {}), [nav, aliases]);
  const r = useMemo(() => resolveNav(ix, current), [ix, current]);

  useEffect(() => localStorage.setItem(NAV_KEY, JSON.stringify(nav)), [nav]);

  // ---- Back button: step back through pages and close panels, instead of leaving the app ----------------
  const overlayOpen = !!(palette || find || askOpen || syncOpen || settingsOpen || showBin || tidying || importing || showCapture || sharing || historyFor || aiFor || moving);
  const overlayRef = useRef(false);
  overlayRef.current = overlayOpen;
  const pageKey = r.page ? (r.page.meta?.id ?? r.page.id) : '';
  const closeAll = () => {
    setPalette(false); setFind(null); setAskOpen(false); setSyncOpen(false); setSettingsOpen(false); setShowBin(false); setTidying(false); setImporting(false); setShowCapture(false);
    setSharing(null); setHistoryFor(null); setAiFor(null); setMoving(false);
  };
  const closeAllRef = useRef(closeAll);
  closeAllRef.current = closeAll;

  useBackButton({ pageKey, overlayOpen, closeAll, ix, setNav, setMobilePane });

  useBackgroundIndexing(ws, status);
  const matcher = useHandbook(ws, session, status);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && overlayRef.current && !document.querySelector('.dialog-backdrop, .menu-pop, .lightbox')) {
        closeAllRef.current(); // Esc closes whichever full-screen panel is open
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setSideOpen((o) => !o);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAskOpen(false);
        setPalette(true);
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"], .ProseMirror')) {
        e.preventDefault(); // "/" anywhere outside the text puts the cursor in the search box
        setAskOpen(false);
        setPalette(true);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !overlayRef.current) {
        if (stepRef.current(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault(); // previous / next page in this folder
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n') {
        e.preventDefault(); // Ctrl+N belongs to the browser, so a new page is Alt+N
        void addPageRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** The pages beside the selected one (its own folder), for ordering. */
  const pageRows = useMemo(() => pagesOf(ix, r.page && ix.byId.get(r.page.parentId)), [ix, r.page]);
  const selectedPageRow = pageRows.find((p) => p.node.id === r.page?.id);
  const { prevPage, nextPage, stepRef, touch } = usePageStepping({ pageRows, page: r.page, enabled: prefs.pageStepping, setNav });

  const crumbs = r.page ? pathTo(ix, r.page.id).slice(0, -1).map((n) => n.name).join(' › ') : r.folder ? pathTo(ix, r.folder.id).map((n) => n.name).join(' › ') : '';

  const allFolderIds = useMemo(() => [...ix.byId.values()].filter((n) => n.kind === 'folder' && n.name !== '.jnote' && n.name !== '_attachments').map((n) => n.id), [ix]);

  // New notebook / folder: an empty row appears in the tree with the cursor in it (no popup).
  const [draft, setDraft] = useState<{ parentId: string | null } | undefined>();
  const [renamingId, setRenamingId] = useState<string>();
  function addTopFolder() {
    setSideOpen(true);
    setDraft({ parentId: null });
  }
  function addFolder(parent: NodeRec) {
    setSideOpen(true);
    setNav({ open: [...new Set([...r.open, parent.id])], folder: parent.id, page: r.page?.id });
    setDraft({ parentId: parent.id });
  }
  async function finishDraft(name: string | null) {
    const d = draft;
    setDraft(undefined);
    if (!d || !name) return;
    if (d.parentId === null) {
      const id = await ws.repo.createNotebook(name);
      setNav({ open: [...r.open, id], folder: id });
    } else {
      const id = await ws.repo.createFolder(d.parentId, name, 'section');
      setNav({ open: [...new Set([...r.open, d.parentId, id])], folder: id });
    }
  }
  const addPageRef = useRef<() => Promise<void>>(async () => {});
  async function addPage(folder: NodeRec | undefined = r.folder) {
    if (!folder) return addTopFolder();
    const id = await ws.repo.createPage(folder.id);
    setNav({ open: [...r.open, folder.id], page: id });
    setMobilePane('editor');
  }
  addPageRef.current = () => addPage();
  function rename(id: string) {
    setRenamingId(id);
  }
  async function finishRename(id: string, name: string | null) {
    setRenamingId(undefined);
    const cur = ix.byId.get(id);
    if (name && cur && name !== cur.name) await ws.repo.renameFolder(id, name);
  }
  /** Delete with Undo instead of "Are you sure?" (only a whole notebook still asks first). */
  async function remove(id: string, what: string, name: string) {
    if (what === 'notebook' && !(await dialogs.confirm(`Delete the notebook “${name}” and everything in it? It moves to the Bin, where it can be restored.`, { okLabel: 'Delete', danger: true }))) return;
    const driveId = await ws.db.currentId(id);
    const undo = await ws.repo.deleteNode(id);
    if (!undo) return;
    toasts.show(`Deleted “${name}”`, {
      action: {
        label: 'Undo',
        run: () => void (async () => {
          if (await undo()) return toasts.ok(`“${name}” is back`);
          // Already moved to the Bin in Drive: bring it back from there.
          const item = (await ws.bin.list()).find((b) => b.id === driveId);
          if (!item) throw new Error(`“${name}” is in the Bin (More → Bin) but could not be restored automatically.`);
          await ws.bin.restore(item, ws.rootId);
          toasts.ok(`“${name}” is back`);
        })().catch((e: Error) => toasts.error(friendlyError(e))),
      },
      ms: 8000,
    });
  }
  /** Move a page, with Undo (back to the folder it came from). */
  async function movePageTo(pageId: string, folderId: string, open = true) {
    const before = (await ws.db.nodes.get(await ws.db.currentId(pageId)))?.parentId;
    await ws.repo.movePage(pageId, folderId);
    if (open) await openPage(pageId);
    const to = ix.byId.get(folderId)?.name ?? 'the folder';
    if (before && before !== folderId)
      toasts.show(`Moved to “${to}”`, {
        action: { label: 'Undo', run: () => void ws.repo.movePage(pageId, before).catch((e: Error) => toasts.error(friendlyError(e))) },
        ms: 8000,
      });
  }
  function toggleFolder(folder: NodeRec) {
    const open = new Set(r.open);
    if (open.has(folder.id)) open.delete(folder.id);
    else open.add(folder.id);
    setNav({ open: [...open], folder: folder.id, page: r.page?.id });
  }

  /** Jump to a folder from search: open it and everything above it, and show it in the library. */
  function openFolder(folderId: string) {
    const path = pathTo(ix, folderId);
    setNav((n) => ({ open: [...new Set([...n.open, ...path.map((x) => x.id)])], folder: folderId, page: undefined }));
    setSideOpen(true);
    setMobilePane('pages');
  }
  const findFolders = useCallback((q: string): FolderMatch[] => {
    const out: FolderMatch[] = [];
    for (const n of ix.byId.values()) {
      if (n.kind !== 'folder' || n.name.startsWith('.') || n.name === '_attachments' || !n.name.toLowerCase().includes(q)) continue;
      const path = pathTo(ix, n.id);
      if (!path.length || path[0].name === '.jnote') continue;
      out.push({ id: n.id, name: n.name, where: path.slice(0, -1).map((x) => x.name).join(' / '), top: path.length === 1 });
    }
    return out.sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || Number(b.top) - Number(a.top) || a.name.localeCompare(b.name));
  }, [ix]);

  async function openPage(pageNodeId: string) {
    // Read the folders fresh: the page may have just been created or moved, so the on-screen index can be out of date.
    const fresh = indexNodes(await ws.db.nodes.toArray(), ws.rootId);
    const id = await ws.db.currentId(pageNodeId);
    const path = pathTo(fresh, id);
    if (path.length < 2) return;
    setNav((n) => ({ open: [...new Set([...n.open, ...path.slice(0, -1).map((x) => x.id)])], page: id }));
    setMobilePane('editor');
    setFind(null);
    setAskOpen(false);
  }

  /** Open a page by its permanent id (the id in links). False if this device does not have it. */
  async function openByMetaId(metaId: string): Promise<boolean> {
    const node = await ws.db.nodes.filter((x) => x.kind === 'page' && x.dirty !== 'trash' && (x.meta?.id === metaId || x.id === metaId)).first();
    if (node) await openPage(node.id);
    return !!node;
  }
  const openByMetaIdRef = useRef(openByMetaId);
  openByMetaIdRef.current = openByMetaId;
  const synced = status.state !== 'syncing' && !status.loading;
  useEffect(() => {
    if (!goto || !('page' in goto) || !nodes) return;
    let live = true;
    void openByMetaIdRef.current(goto.page).then((ok) => {
      if (!live || (!ok && !synced)) return; // not on this device yet: look again once Drive has been read
      setGoto(null);
      if (!ok) toasts.error('That note is not in your library. It may have been deleted.');
    });
    return () => { live = false; };
  }, [goto, nodes, synced]);
  useEffect(() => {
    const onLink = (e: Event) => void openByMetaIdRef.current((e as CustomEvent<string>).detail).then((ok) => { if (!ok) toasts.error('That note is not in your library. It may have been deleted.'); });
    document.addEventListener('jnote:open-page', onLink);
    return () => document.removeEventListener('jnote:open-page', onLink);
  }, []);
  async function copyLink(page: NodeRec) {
    try {
      await navigator.clipboard.writeText(pageAddress(location.origin, page.meta?.id ?? page.id));
      toasts.ok('Link copied. Paste it into another note, or anywhere you want a way back here.');
    } catch {
      toasts.error('The link could not be copied. Your browser blocked it.');
    }
  }

  /** The pages of the current page or of a whole folder (sub-folders included), in order, ready to print or share. */
  async function collect(folder?: NodeRec): Promise<{ pages: PrintablePage[]; missing: number }> {
    const rows = folder ? pagesBelow(ix, folder) : pageRows.filter((p) => p.node.id === r.page?.id);
    const out: PrintablePage[] = [];
    let missing = 0;
    for (const { node, level } of rows) {
      const body = (await ws.db.bodies.get(node.id))?.body;
      if (body === undefined) { missing++; continue; } // not downloaded yet
      out.push({ title: node.meta?.title ?? node.name, tags: node.meta?.tags ?? [], body, sectionId: node.parentId, level });
    }
    return { pages: out, missing };
  }

  /** Print one page, or every page in a folder in order. */
  async function print(folder?: NodeRec) {
    const { pages: out, missing } = await collect(folder);
    if (!out.length) return dialogs.notify('Nothing to print yet. The pages may still be downloading.');
    if (missing && !(await dialogs.confirm(`${missing} page(s) have not finished downloading and will be left out. Print the rest?`, { okLabel: 'Print' }))) return;
    await printPages(out, (path, sectionId) => ws.attachments.get(path, sectionId));
  }

  const commands: Command[] = [
    { id: 'new-page', label: 'New page', keys: 'Alt+N', run: () => void addPage() },
    { id: 'new-notebook', label: 'New notebook', run: () => addTopFolder() },
    { id: 'toggle-library', label: sideOpen ? 'Hide library' : 'Show library', keys: 'Ctrl+\\', run: () => setSideOpen((o) => !o) },
    { id: 'advanced-search', label: 'Advanced search (tags, to-dos, folders)', run: () => setFind({ tab: 'search' }) },
    { id: 'tags', label: 'Tags and to-dos', run: () => setFind({ tab: 'tags' }) },
    { id: 'ask', label: 'Ask Claude about your notes', run: () => { setAskStarted(true); setAskOpen(true); } },
    { id: 'import', label: 'Import from OneNote', run: () => setImporting(true) },
    { id: 'capture', label: 'Capture from web, phone or email', run: () => setShowCapture(true) },
    { id: 'bin', label: 'Open the Bin', run: () => setShowBin(true) },
    { id: 'tidy', label: 'Tidy up (folders and duplicates)', run: () => setTidying(true) },
    { id: 'settings', label: 'Settings (layout and navigation)', run: () => setSettingsOpen(true) },
    ...(r.page ? [
      { id: 'pin', label: r.page.meta?.pinned ? 'Unpin this page' : 'Pin this page', run: () => void ws.repo.setPagePinned(r.page!.id, !r.page!.meta?.pinned).then(() => toasts.ok(r.page!.meta?.pinned ? 'Unpinned' : 'Pinned to the top')) },
      { id: 'move', label: 'Move this page…', run: () => setMoving(true) },
      { id: 'print', label: 'Print this page or save as PDF', run: () => void print() },
      { id: 'history', label: 'Page history', run: () => setHistoryFor(r.page!.id) },
      { id: 'share', label: 'Share this page as a link', run: () => setSharing({}) },
    ] : []),
  ];

  // Right-click (and the ⋯ button) on anything: short lists, same words everywhere.
  const afterSelect = useRef<{ id: string; fn: () => void } | null>(null);
  useEffect(() => {
    const a = afterSelect.current;
    if (a && r.page?.id === a.id) { afterSelect.current = null; a.fn(); }
  }, [r.page?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPage = (node: NodeRec, fn: () => void) => {
    if (r.page?.id === node.id) return fn();
    afterSelect.current = { id: node.id, fn };
    setNav({ open: [...r.open], page: node.id });
  };
  /** Bookmark colours for a folder or page (tabs and sidebar dots). */
  const colourItems = (node: NodeRec): MenuItem[] => {
    const current = node.kind === 'folder' ? node.sidecar?.color : node.meta?.color;
    const set = (c: string | undefined) => void (node.kind === 'folder' ? ws.repo.setFolderColor(node.id, c) : ws.repo.setPageColor(node.id, c));
    return [
      ...BOOKMARK_COLORS.map((c) => ({ label: c.label, swatch: `var(--bm-${c.id})`, checked: current === c.id, onClick: () => set(c.id) })),
      { label: 'No colour', swatch: 'transparent', checked: !current, onClick: () => set(undefined) },
    ];
  };
  const lastPointer = useRef({ x: 200, y: 200 });
  useEffect(() => {
    const at = (e: PointerEvent) => { lastPointer.current = { x: e.clientX, y: e.clientY }; };
    window.addEventListener('pointerdown', at, true);
    return () => window.removeEventListener('pointerdown', at, true);
  }, []);
  const [colourMenu, setColourMenu] = useState<{ x: number; y: number; node: NodeRec }>();
  const chooseColour = (node: NodeRec) => setColourMenu({ ...lastPointer.current, node });
  const tabMenu = (node: NodeRec): MenuItem[] => [
    { label: node.kind === 'folder' ? `Open “${node.name}”` : 'Open page', onClick: () => (node.kind === 'folder' ? openFolderTab(node) : openPageTab(node)) },
    'sep',
    ...colourItems(node),
  ];
  function openFolderTab(f: NodeRec) {
    const path = pathTo(ix, f.id);
    setNav((n) => ({ open: [...new Set([...n.open, ...path.map((x) => x.id)])], folder: f.id, page: undefined }));
  }
  function openPageTab(p: NodeRec) {
    setNav((n) => ({ open: n.open, folder: r.folder?.id, page: p.id }));
    setMobilePane('editor');
  }

  const menuFor = (node: NodeRec): MenuItem[] => {
    if (node.kind === 'folder') {
      const nb = node.parentId === ws.rootId;
      return [
        { label: nb ? 'New page in this notebook' : 'New page here', onClick: () => void addPage(node) },
        { label: nb ? 'New folder in this notebook' : 'New folder here', onClick: () => addFolder(node) },
        { label: nb ? 'Rename notebook' : 'Rename folder', onClick: () => rename(node.id) },
        { label: 'Colour…', onClick: () => chooseColour(node) },
        'sep',
        ...(nb
          ? [
              { label: 'Move notebook up', onClick: () => void ws.repo.moveNotebook(node.id, -1).then((ok) => !ok && toasts.ok('Already at the top')) },
              { label: 'Move notebook down', onClick: () => void ws.repo.moveNotebook(node.id, 1).then((ok) => !ok && toasts.ok('Already at the bottom')) },
            ]
          : [{ label: 'Promote (move up a level)', onClick: () => void ws.repo.promoteFolder(node.id).then((ok) => ok && toasts.ok('Moved up a level')) }]),
        { label: 'Demote (put inside the folder above)', onClick: () => void ws.repo.demoteFolder(node.id).then((ok) => { if (ok) toasts.ok('Moved inside the folder above'); else toasts.ok('Nothing above to move into') }) },
        'sep',
        { label: nb ? 'Print notebook or save as PDF' : 'Print folder or save as PDF', onClick: () => void print(node) },
        { label: nb ? 'Share notebook as a link' : 'Share folder as a link', onClick: () => setSharing({ folder: node }) },
        'sep',
        { label: nb ? 'Delete notebook…' : 'Delete folder', danger: true, onClick: () => void remove(node.id, nb ? 'notebook' : 'folder', node.name) },
      ];
    }
    const title = node.meta?.title ?? node.name;
    return [
      { label: node.meta?.pinned ? 'Unpin' : 'Pin to top', onClick: () => void ws.repo.setPagePinned(node.id, !node.meta?.pinned) },
      { label: 'Rename page', onClick: () => onPage(node, () => setTimeout(() => { const t = document.querySelector<HTMLInputElement>('.title'); t?.focus(); t?.select(); }, 60)) },
      { label: 'Move to…', onClick: () => onPage(node, () => setMoving(true)) },
      { label: 'Colour…', onClick: () => chooseColour(node) },
      'sep',
      { label: 'Delete page', danger: true, onClick: () => void remove(node.id, 'page', title) },
    ];
  };
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number }>();

  if (!nodes)
    return (
      <div className="shell-loading">
        <div className="sk-side"><Skeleton lines={9} /></div>
        <div className="sk-main"><Skeleton title lines={6} label="Opening your notes…" /></div>
      </div>
    );

  const pageActions = (action: 'up' | 'down' | 'indent' | 'outdent') => r.page && ws.repo.reorderPage(r.page.id, action);

  return (
    <div className="shell workspace">
      <header>
        <button className="ghost side-toggle" aria-pressed={sideOpen} title="Show or hide the library (Ctrl+\\)" onClick={() => setSideOpen((o) => !o)}>{sideOpen ? 'Hide library' : 'Show library'}</button>
        <span className="brand"><AppMark />{APP_NAME}</span>
        <Version inline />
        <span className="grow" />
        <SearchBox
          ws={ws}
          commands={commands}
          open={palette}
          onOpenChange={(o) => { if (o) setAskOpen(false); setPalette(o); }}
          onOpenPage={(id) => void openPage(id)}
          onOpenFolder={openFolder}
          findFolders={findFolders}
          handbook={matcher?.index.home}
          start={startSearch}
        />
        <span className="grow" />
        <SyncBadge status={status} onClick={() => (status.state === 'auth' ? signInAgain() : setSyncOpen((o) => !o))} />
        <button className="ghost" title="Ask questions about your notes" onClick={() => { setPalette(false); setAskStarted(true); setAskOpen((o) => !o); }}>Ask</button>
        <Menu
          label="More"
          items={[
            { label: 'Tags and to-dos', onClick: () => setFind({ tab: 'tags' }) },
            { label: 'Tidy up', onClick: () => setTidying(true) },
            { label: 'Bin (deleted items)', onClick: () => setShowBin(true) },
            { label: 'Capture from web, phone or email', onClick: () => setShowCapture(true) },
            { label: 'Import from OneNote', onClick: () => setImporting(true) },
            'sep',
            { label: 'Settings…', onClick: () => setSettingsOpen(true) },
            { label: 'Sign out', onClick: onSignOut },
          ]}
        />
      </header>


      {find && (
        <div className="overlay">
          <FindView ws={ws} drive={session.drive} initialTab={find.tab} initialTag={find.tag} onOpen={(id) => void openPage(id)} onClose={() => setFind(null)} />
        </div>
      )}

      {syncOpen && (
        <SyncPanel
          ws={ws}
          status={status}
          staysSignedIn={session.auth.usesServer}
          onSignIn={signInAgain}
          onOpenPage={(id) => { setSyncOpen(false); void openPage(id); }}
          onClose={() => setSyncOpen(false)}
        />
      )}

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}

      {askStarted && (
        <div className="drop-backdrop" hidden={!askOpen} onMouseDown={(e) => e.target === e.currentTarget && setAskOpen(false)}>
          <div className="drop-panel">
          <AskView ws={ws} session={session} onOpen={(id) => void openPage(id)} onClose={() => setAskOpen(false)} />
          </div>
        </div>
      )}

      {sharing && (
        <div className="overlay">
          <ShareView
            ws={ws}
            title={sharing.folder ? sharing.folder.name : (r.page?.meta?.title ?? r.page?.name ?? 'Page')}
            what={sharing.folder ? 'folder' : 'page'}
            collect={() => collect(sharing.folder)}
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
            await movePageTo(id, folderId).catch((e: Error) => toasts.error(friendlyError(e)));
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

      {tidying && (
        <div className="overlay">
          <TidyView ws={ws} session={session} onClose={() => setTidying(false)} />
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

      {!draft && (r.top.length === 0 || r.top.every((n) => n.name === 'Inbox' && (ix.kids.get(n.id) ?? []).length === 0)) ? (
        <main className="empty">
          <h2>Welcome to {APP_NAME}</h2>
          {status.state === 'syncing' || status.loading ? (
            <p className="muted">Reading your Drive folder…</p>
          ) : (
            <>
              <p>{APP_NAME} has three things:</p>
              <ol className="steps">
                <li><strong>Notebooks</strong> are the top level, one for each area of your work, such as Projects, Proposals or a Handbook</li>
                <li><strong>Folders</strong> sit inside a notebook (or inside another folder), as deep as you like, to keep things tidy</li>
                <li><strong>Pages</strong> are where you write. A page lives in a notebook or a folder</li>
              </ol>
              <button onClick={addTopFolder}>Create your first notebook</button>
              <p className="muted">Coming from OneNote? Use More ▾ then Import from OneNote.</p>
            </>
          )}
        </main>
      ) : (
        <div className={`body pane-${mobilePane}${sideOpen ? '' : ' side-hidden'}${resizing ? ' resizing' : ''}${threeCols ? ' three' : ''}`} style={{ ['--side-w' as string]: `${sideW}rem` }}>
          <aside className="pages library" aria-label="Library" onContextMenu={(e) => { e.preventDefault(); setBgMenu({ x: e.clientX, y: e.clientY }); }}>
            {bgMenu && <ContextMenu x={bgMenu.x} y={bgMenu.y} items={[
              { label: 'New notebook', onClick: () => addTopFolder() },
              'sep',
              { label: 'Collapse all', onClick: () => setNav({ open: [], folder: r.picked?.id, page: r.page?.id }) },
              { label: 'Expand all', onClick: () => setNav({ open: allFolderIds, folder: r.picked?.id, page: r.page?.id }) },
            ]} onClose={() => setBgMenu(undefined)} />}
            <QuickLists ws={ws} ix={ix} top={r.top} page={r.page} smartLists={prefs.smartLists}
              onOpenPage={(id) => void openPage(id)} onShowAll={(tab) => setFind({ tab })} onOpenFolder={openFolder} />
            <div className="lib-head">
              <h3>Notebooks</h3>
              <button className="ghost small plus" aria-label="New notebook" title="New notebook" onClick={() => addTopFolder()}>＋</button>
            </div>
            <Outline
              foldersOnly={threeCols}
              menuFor={menuFor}
              draft={draft}
              onDraft={(n) => void finishDraft(n)}
              renamingId={renamingId}
              onRename={(id, n) => void finishRename(id, n)}
              rows={r.rows}
              pageId={r.page?.id}
              folderId={r.picked?.id}
              actions={{
                selectPage: (node) => { setNav({ open: [...r.open], page: node.id }); setMobilePane('editor'); },
                toggleFolder,
                addPage: (folder) => void addPage(folder),
                addFolder: (parent) => addFolder(parent),
                rename: (folder) => rename(folder.id),
                remove: (folder) => void remove(folder.id, 'folder', folder.name),
                moveInto: (pageId, folder) => void movePageTo(pageId, folder.id).catch((err: Error) => toasts.error(friendlyError(err))),
                placeNotebook: (id, target, pos) => void ws.repo.placeNotebook(id, target.id, pos).catch((err: Error) => toasts.error(friendlyError(err))),
                place: (pageId, target, pos) =>
                  void (async () => {
                    const moved = ix.byId.get(pageId);
                    if (moved && moved.parentId !== target.parentId) await ws.repo.movePage(pageId, target.parentId);
                    await ws.repo.placePage(pageId, target.id, pos);
                  })().catch((err: Error) => toasts.error(friendlyError(err))),
              }}
            />
            <p className="side-tip">Right-click anything for options.</p>
          </aside>
          <div className="resizer" role="separator" aria-orientation="vertical" aria-label="Resize library" onPointerDown={startResize} onDoubleClick={() => setSideW(17.5)} />
          {threeCols && (
            <PageList ws={ws} ix={ix} folder={r.folder} pageId={r.page?.id} onOpenPage={openPageTab} onAddPage={() => void addPage()} menuFor={menuFor} />
          )}
          <main className="editor" {...touch}>
            <div className="pagebar">
              <button className="back" onClick={() => setMobilePane('pages')}>‹ Library</button>
              {prefs.pathMenus
                ? <Crumbs ix={ix} folder={r.folder} page={r.page} onOpenFolder={openFolderTab} onOpenPage={openPageTab} />
                : crumbs && <span className="crumbs" title={crumbs}>{crumbs}</span>}
              <span className="grow" />
              {r.page && <UndoRedo />}
              {r.page && prefs.pageStepping && (prevPage || nextPage) && (
                <span className="stepper">
                  <button className="ghost" disabled={!prevPage} title={prevPage ? `Previous: ${prevPage.meta?.title ?? prevPage.name} (Alt+↑)` : 'First page in this folder'} onClick={() => stepRef.current(-1)}>‹ Prev</button>
                  <button className="ghost" disabled={!nextPage} title={nextPage ? `Next: ${nextPage.meta?.title ?? nextPage.name} (Alt+↓)` : 'Last page in this folder'} onClick={() => stepRef.current(1)}>Next ›</button>
                </span>
              )}
              {r.page && selectedPageRow && (
                <>
                  <button className="ghost" title="AI: tidy, summarise, action items, tags" onClick={() => setAiFor(r.page!.id)}>AI</button>
                  <button className="ghost" title="Make a read-only link to this page" onClick={() => setSharing({})}>Share</button>
                  <Menu
                    label="Page"
                    title="Order, move, print, history, delete"
                    items={[
                      { label: 'Move up in list', onClick: () => pageActions('up') },
                      { label: 'Move down in list', onClick: () => pageActions('down') },
                      { label: 'Make subpage of the page above', onClick: () => pageActions('indent') },
                      { label: 'Promote to a full page', onClick: () => pageActions('outdent') },
                      { label: 'Move to another folder…', onClick: () => setMoving(true) },
                      { label: r.page.meta?.pinned ? 'Unpin from top' : 'Pin to top', onClick: () => void ws.repo.setPagePinned(r.page!.id, !r.page!.meta?.pinned) },
                      { label: 'Copy link to this page', onClick: () => void copyLink(r.page!) },
                      'sep',
                      { label: 'Print or save as PDF', onClick: () => void print() },
                      { label: 'Page history and restore', onClick: () => setHistoryFor(r.page!.id) },
                      'sep',
                      { label: 'Delete page', danger: true, onClick: () => remove(r.page!.id, 'page', r.page!.meta?.title ?? r.page!.name) },
                    ]}
                  />
                </>
              )}
            </div>
            {r.folder && prefs.folderTabs && (
              <FolderTabs
                ix={ix}
                folder={r.folder}
                pageId={r.page?.id}
                isNotebook={r.folder.parentId === ws.rootId}
                onOpenPage={openPageTab}
                onOpenFolder={openFolderTab}
                menuFor={tabMenu}
              />
            )}
            {colourMenu && <ContextMenu x={colourMenu.x} y={colourMenu.y} items={colourItems(colourMenu.node)} onClose={() => setColourMenu(undefined)} />}
            {r.page ? (
              <>
                <PageEditor key={r.page.meta?.id ?? r.page.id} ws={ws} pageId={r.page.id} />
                {prefs.linked && <LinkedStrip ws={ws} matcher={matcher} pageId={r.page.id} title={r.page.meta?.title ?? r.page.name} onOpenPage={(id) => void openPage(id)} />}
              </>
            ) : r.folder && prefs.folderOverview ? (
              <FolderOverview
                ws={ws}
                ix={ix}
                folder={r.folder}
                onOpenPage={openPageTab}
                onOpenFolder={openFolderTab}
                menuFor={menuFor}
                onAddPage={() => void addPage()}
                onAddFolder={() => addFolder(r.folder!)}
              />
            ) : (
              <div className="editor-empty">
                {r.folder ? (
                  <>
                    {(() => {
                      // A folder of folders is for folders: no "Add page" there (James), just point at the tabs.
                      const onlyFolders = !r.pages.length && (ix.kids.get(r.folder.id) ?? []).some((k) => k.kind === 'folder');
                      return (
                        <>
                          <p>{r.pages.length ? `Choose a page${prefs.folderTabs ? ' from the tabs above' : ' in the library'}, or add a new one to “${r.folder.name}”.` : onlyFolders ? `“${r.folder.name}” holds folders. Choose one${prefs.folderTabs ? ' from the tabs above' : ' in the library'}.` : `“${r.folder.name}” has no pages yet.`}</p>
                          <div className="row">
                            {!onlyFolders && <button onClick={() => void addPage()}>＋ Add page</button>}
                            <button className="ghost" onClick={() => void addFolder(r.folder!)}>＋ Folder inside</button>
                          </div>
                        </>
                      );
                    })()}
                  </>
                ) : (
                  <p>Choose a page in the library.</p>
                )}
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
