import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Workspace } from '../auth/session';
import { editorExtensions } from './extensions';
import { Toolbar } from './Toolbar';

export function PageEditor({ ws, pageId }: { ws: Workspace; pageId: string }) {
  const node = useLiveQuery(() => ws.db.nodes.get(pageId), [pageId]);
  const bodyRec = useLiveQuery(() => ws.db.bodies.get(pageId), [pageId]);
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    setLoadError(undefined);
    if (node && !node.loaded) ws.engine.ensureLoaded(pageId).catch((e) => setLoadError((e as Error).message));
  }, [ws, pageId, node?.loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!node) return null;
  if (!node.loaded || !bodyRec) {
    return <div className="editor-empty muted">{loadError ? `Couldn't load this page (${loadError}). It will retry when you're online.` : 'Loading…'}</div>;
  }
  // `rev` only changes when the page was edited elsewhere, so the editor reloads then and not while you type.
  // The key uses the page's permanent id (not the node id, which changes once when the page first syncs),
  // so the editor is not rebuilt, and your cursor is not lost, when that happens.
  const stableId = node.meta?.id ?? node.id;
  return <EditorInner key={`${stableId}:${bodyRec.rev}`} ws={ws} pageId={node.id} title={node.meta?.title ?? node.name} initialBody={bodyRec.body} />;
}

function EditorInner({ ws, pageId, title: initialTitle, initialBody }: { ws: Workspace; pageId: string; title: string; initialBody: string }) {
  const [title, setTitle] = useState(initialTitle);
  const idRef = useRef(pageId);
  idRef.current = pageId; // follows the node id if sync swaps it; repo methods also resolve stale ids
  const pendingBody = useRef<string | null>(null);
  const pendingTitle = useRef<string | null>(null);
  const bodyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const titleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = () => {
    clearTimeout(bodyTimer.current);
    clearTimeout(titleTimer.current);
    if (pendingBody.current !== null) void ws.repo.setPageBody(idRef.current, pendingBody.current);
    if (pendingTitle.current !== null) void ws.repo.setPageTitle(idRef.current, pendingTitle.current);
    pendingBody.current = pendingTitle.current = null;
  };

  const editor = useEditor({
    extensions: editorExtensions(),
    content: initialBody,
    contentType: 'markdown',
    editorProps: { attributes: { class: 'prose', 'aria-label': 'Page content' } },
    onUpdate: ({ editor }) => {
      pendingBody.current = editor.getMarkdown();
      clearTimeout(bodyTimer.current);
      bodyTimer.current = setTimeout(flush, 600);
    },
  });

  // Never lose typing: save when the tab is hidden or closed, and when switching pages.
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="editor-pane">
      <input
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
      {editor && <Toolbar editor={editor} />}
      <EditorContent editor={editor} className="editor-content" />
    </div>
  );
}
