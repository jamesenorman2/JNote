import { useEffect, useRef, useState } from 'react';
import { Skeleton } from '../common/Skeleton';
import { friendlyError } from '../../model/friendly';
import { EditorContent, useEditor } from '@tiptap/react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Editor } from '@tiptap/react';
import type { Workspace } from '../../auth/session';
import { editorExtensions } from './extensions';
import { Toolbar } from './Toolbar';
import { TagBar } from './TagBar';
import { CanvasPage } from './CanvasPage';
import { parseBoxes } from '../../model/canvas';
import { dialogs } from '../common/dialogs';
import { pageIdIn } from '../../links/address';

export function PageEditor({ ws, pageId }: { ws: Workspace; pageId: string }) {
  // One query for both, so the page and its text always belong together (two separate queries can briefly show
  // the new page's title with the previous page's text, and typing then would overwrite the new page with it).
  const data = useLiveQuery(async () => {
    const [node, body] = await Promise.all([ws.db.nodes.get(pageId), ws.db.bodies.get(pageId)]);
    return { node, body };
  }, [pageId]);
  const node = data?.node;
  const bodyRec = data?.body;
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    setLoadError(undefined);
    if (node && !node.loaded) ws.engine.ensureLoaded(pageId).catch((e) => setLoadError(friendlyError(e)));
  }, [ws, pageId, node?.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!node) return null;
  // A page whose text is being refreshed from Drive keeps showing the text we have (the editor updates in place);
  // "Loading…" is only for a page we have never had.
  if (!bodyRec) {
    if (loadError) return <div className="editor-empty muted">Couldn't open this page yet: {loadError}. It will try again when you're online.</div>;
    return (
      <div className="editor-loading">
        <h1 className="page-title-static">{node.meta?.title ?? node.name.replace(/\.md$/, '')}</h1>
        <Skeleton lines={6} label="Downloading this page from Google Drive…" />
      </div>
    );
  }
  // `rev` only changes when the page was edited elsewhere, so the editor reloads then and not while you type.
  // The key uses the page's permanent id (not the node id, which changes once when the page first syncs),
  // so the editor is not rebuilt, and your cursor is not lost, when that happens.
  const stableId = node.meta?.id ?? node.id;
  if (node.meta?.layout === 'canvas') {
    return <CanvasPage key={`${stableId}:${bodyRec.rev}:c`} ws={ws} pageId={node.id} sectionId={node.parentId} title={node.meta?.title ?? node.name} initialBody={bodyRec.body} initialBoxes={parseBoxes(node.meta?.canvas)} />;
  }
  return <EditorInner key={stableId} ws={ws} pageId={node.id} sectionId={node.parentId} title={node.meta?.title ?? node.name} initialBody={bodyRec.body} rev={bodyRec.rev} />;
}

function EditorInner({ ws, pageId, sectionId, title: initialTitle, initialBody, rev }: { ws: Workspace; pageId: string; sectionId: string; title: string; initialBody: string; rev: number }) {
  const [title, setTitle] = useState(initialTitle);
  const idRef = useRef(pageId);
  idRef.current = pageId; // follows the node id if sync swaps it; repo methods also resolve stale ids
  const sectionRef = useRef(sectionId);
  sectionRef.current = sectionId;
  const editorRef = useRef<Editor | null>(null);
  const objectUrls = useRef<string[]>([]);
  const titleBox = useRef<HTMLInputElement>(null);
  const [zoomSrc, setZoomSrc] = useState<string>();
  // Pictures are selected by a click (to resize or crop); their View button or a double-click opens the large view.
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onView = (e: Event) => {
      if (!paneRef.current?.contains(e.target as Node)) return;
      e.preventDefault();
      setZoomSrc((e as CustomEvent<string>).detail);
    };
    document.addEventListener('jnote:view-picture', onView);
    return () => document.removeEventListener('jnote:view-picture', onView);
  }, []);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: React.DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  // A brand-new page: put the cursor in the title with the placeholder name selected, so typing replaces it.
  useEffect(() => {
    if (initialTitle === 'Untitled page') { titleBox.current?.focus(); titleBox.current?.select(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Show an attached picture: from this device if we have it, else fetched from Drive. */
  const resolveAttachment = async (path: string) => {
    const blob = await ws.attachments.get(path, sectionRef.current);
    if (!blob) return undefined;
    const url = URL.createObjectURL(blob);
    objectUrls.current.push(url);
    return url;
  };

  const openAttachment = async (href: string) => {
    const blob = await ws.attachments.get(href, sectionRef.current);
    if (!blob) return dialogs.notify("This file isn't on this device yet. Connect to the internet and try again.");
    const url = URL.createObjectURL(blob);
    objectUrls.current.push(url);
    if (/^(image|audio|video|text)\/|pdf$/.test(blob.type)) window.open(url, '_blank');
    else {
      const a = document.createElement('a');
      a.href = url;
      a.download = decodeURIComponent(href.split('/').pop() ?? 'file');
      a.click();
    }
  };

  const insertFiles = async (files: File[]) => {
    const editor = editorRef.current;
    if (!editor) return;
    for (const f of files) {
      const path = await ws.attachments.add(idRef.current, f, f.name || 'pasted-image.png');
      const name = decodeURIComponent(path.split('/').pop()!);
      if (f.type.startsWith('image/')) editor.chain().focus().setImage({ src: path, alt: name }).run();
      else
        editor
          .chain()
          .focus()
          .insertContent([{ type: 'text', text: f.name || name, marks: [{ type: 'link', attrs: { href: path } }] }, { type: 'text', text: ' ' }])
          .run();
    }
  };
  const pendingBody = useRef<string | null>(null);
  const pendingTitle = useRef<string | null>(null);
  const bodyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const titleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = (): Promise<unknown> => {
    clearTimeout(bodyTimer.current);
    clearTimeout(titleTimer.current);
    const writes: Promise<unknown>[] = [];
    if (pendingBody.current !== null) writes.push(ws.repo.setPageBody(idRef.current, pendingBody.current));
    if (pendingTitle.current !== null) writes.push(ws.repo.setPageTitle(idRef.current, pendingTitle.current));
    pendingBody.current = pendingTitle.current = null;
    return Promise.all(writes);
  };

  const editor = useEditor({
    extensions: editorExtensions(resolveAttachment),
    content: initialBody,
    contentType: 'markdown',
    editorProps: {
      attributes: { class: 'prose', 'aria-label': 'Page content' },
      handlePaste: (_view, ev) => {
        const files = [...(ev.clipboardData?.files ?? [])];
        if (!files.length) return false;
        void insertFiles(files);
        return true;
      },
      handleDrop: (_view, ev) => {
        dragDepth.current = 0;
        setDragging(false);
        const files = [...(ev.dataTransfer?.files ?? [])];
        if (!files.length) return false;
        ev.preventDefault();
        void insertFiles(files);
        return true;
      },
      handleClick: (_view, _pos, ev) => {
        const href = (ev.target as HTMLElement).closest?.('a')?.getAttribute('href');
        const other = href && pageIdIn(href, location.origin); // a link to another note opens it here
        if (other) {
          ev.preventDefault();
          document.dispatchEvent(new CustomEvent('jnote:open-page', { detail: other }));
          return true;
        }
        if (!href?.startsWith('_attachments/')) return false;
        ev.preventDefault();
        void openAttachment(href);
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      pendingBody.current = editor.getMarkdown();
      clearTimeout(bodyTimer.current);
      bodyTimer.current = setTimeout(flush, 600);
    },
  });

  editorRef.current = editor;

  // The page was changed elsewhere (another device, Claude, a restore): show it in place, keeping the cursor where it was,
  // instead of rebuilding the editor. Skipped while there is unsaved typing here: the sync engine merges that at upload.
  const shownRev = useRef(rev);
  useEffect(() => {
    if (rev === shownRev.current || !editor) return;
    shownRev.current = rev;
    if (pendingBody.current !== null) return;
    const { from, to } = editor.state.selection;
    editor.commands.setContent(initialBody, { contentType: 'markdown', emitUpdate: false });
    const max = editor.state.doc.content.size;
    if (editor.isFocused) editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
  }, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  // Likewise a title changed elsewhere.
  useEffect(() => {
    if (pendingTitle.current === null) setTitle(initialTitle);
  }, [initialTitle]);

  useEffect(() => {
    if (!zoomSrc) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setZoomSrc(undefined);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [zoomSrc]);

  // Download this page's attachments in the background so they open offline too.
  useEffect(() => {
    void ws.attachments.prefetchFor(initialBody, sectionRef.current).catch(() => {});
    return () => objectUrls.current.forEach((u) => URL.revokeObjectURL(u));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Never lose typing: save when the tab is hidden or closed, and when switching pages.
  // Registered once (an effect without deps re-ran on every render and flushed each keystroke, defeating the debounce).
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const save = () => void flushRef.current();
    const onHide = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, []);

  return (
    <div
      className="editor-pane"
      ref={paneRef}
      onDragEnter={(e) => { if (hasFiles(e)) { dragDepth.current++; setDragging(true); } }}
      onDragLeave={(e) => { if (hasFiles(e) && --dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
      onDrop={() => { dragDepth.current = 0; setDragging(false); }}
    >
      {dragging && <div className="dropzone"><strong>Drop to attach</strong><span>Pictures appear in the page, other files become links</span></div>}
      {zoomSrc && <div className="lightbox" role="dialog" aria-label="Picture" onClick={() => setZoomSrc(undefined)}><img src={zoomSrc} alt="" /></div>}
      <input
        ref={titleBox}
        className="title"
        value={title}
        placeholder="Untitled page"
        aria-label="Page title"
        onChange={(e) => {
          setTitle(e.target.value);
          pendingTitle.current = e.target.value.trim() || 'Untitled page';
          clearTimeout(titleTimer.current);
          titleTimer.current = setTimeout(flush, 800);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), editor?.commands.focus('start'))}
      />
      <TagBar ws={ws} pageId={pageId} />
      <EditorContent editor={editor} className="editor-content" />
      <div className="bottombar">
        {editor && <Toolbar editor={editor} onFiles={insertFiles} />}
        <span className="grow" />
        <button className="ghost" title="Place text boxes anywhere on the page" onClick={() => void flush().then(() => ws.repo.setPageLayout(idRef.current, 'canvas'))}>Flow ⇄ Canvas</button>
      </div>
    </div>
  );
}
