import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import type { Workspace } from '../auth/session';
import { DEFAULT_W, estimateHeight, reconcile, splitBlocks, type Box } from '../model/canvas';
import { editorExtensions } from './extensions';
import { TagBar } from './TagBar';
import { Toolbar } from './Toolbar';
import { useAttachmentUi } from './useAttachmentUi';
import { dialogs } from './dialogs';

interface Item {
  key: string;
  md: string;
  box: Box;
}

function useNarrow(): boolean {
  const q = '(max-width: 700px)';
  const [n, setN] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setN(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return n;
}

/** How much bigger than the 15px baseline the interface is drawn (1080p/1440p/4K steps in styles.css). Box data stays in baseline pixels. */
function useScale(): number {
  const read = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 15 || 1;
  const [k, setK] = useState(read);
  useEffect(() => {
    const f = () => setK(read());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return k;
}

/** One text box on the canvas: a small editor with a handle to drag it and an edge to resize it. */
function Block({ item, stacked, k, focus, ui, onMd, onBox, onDelete, onActive }: {
  item: Item; stacked: boolean; k: number; focus: boolean; ui: ReturnType<typeof useAttachmentUi>;
  onMd: (key: string, md: string) => void; onBox: (key: string, patch: Partial<Box>) => void;
  onDelete: (key: string) => void; onActive: (e: Editor) => void;
}) {
  const ref = useRef<Editor | null>(null);
  const editor = useEditor({
    extensions: editorExtensions(ui.resolve),
    content: item.md,
    contentType: 'markdown',
    editorProps: {
      attributes: { class: 'prose block-prose', 'aria-label': 'Text box' },
      handlePaste: (_v, ev) => {
        const files = [...(ev.clipboardData?.files ?? [])];
        if (!files.length || !ref.current) return false;
        void ui.insert(ref.current, files);
        return true;
      },
      handleDrop: (_v, ev) => {
        const files = [...(ev.dataTransfer?.files ?? [])];
        if (!files.length || !ref.current) return false;
        ev.preventDefault();
        void ui.insert(ref.current, files);
        return true;
      },
      handleClick: (_v, _p, ev) => {
        const href = (ev.target as HTMLElement).closest?.('a')?.getAttribute('href');
        if (!href?.startsWith('_attachments/')) return false;
        ev.preventDefault();
        void ui.open(href);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => onMd(item.key, e.getMarkdown()),
    onFocus: ({ editor: e }) => onActive(e),
  });
  ref.current = editor;
  useEffect(() => {
    if (focus && editor) editor.commands.focus('end');
  }, [focus, editor]);

  const drag = (kind: 'move' | 'size') => (down: React.PointerEvent) => {
    if (stacked) return;
    down.preventDefault();
    const el = down.currentTarget as HTMLElement;
    el.setPointerCapture(down.pointerId);
    const start = { x: down.clientX, y: down.clientY, box: item.box };
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - start.x) / k, dy = (e.clientY - start.y) / k;
      if (kind === 'move') onBox(item.key, { x: Math.max(0, start.box.x + dx), y: Math.max(0, start.box.y + dy) });
      else onBox(item.key, { w: Math.max(160, start.box.w + dx) });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  return (
    <div className={`cblock${stacked ? ' stacked' : ''}`} data-key={item.key} style={stacked ? undefined : { left: item.box.x * k, top: item.box.y * k, width: item.box.w * k }}>
      <div className="chandle" onPointerDown={drag('move')} title={stacked ? undefined : 'Drag to move'}>
        <span aria-hidden>⠿</span>
        <button className="ghost" aria-label="Delete text box" onPointerDown={(e) => e.stopPropagation()} onClick={() => onDelete(item.key)}>✕</button>
      </div>
      <EditorContent editor={editor} />
      {!stacked && <div className="cresize" onPointerDown={drag('size')} title="Drag to resize" />}
    </div>
  );
}

export function CanvasPage({ ws, pageId, sectionId, title: initialTitle, initialBody, initialBoxes }: {
  ws: Workspace; pageId: string; sectionId: string; title: string; initialBody: string; initialBoxes: Box[];
}) {
  const idRef = useRef(pageId);
  idRef.current = pageId;
  const sectionRef = useRef(sectionId);
  sectionRef.current = sectionId;
  const ui = useAttachmentUi(ws, idRef, sectionRef);
  const narrow = useNarrow();
  const k = useScale();

  const [title, setTitle] = useState(initialTitle);
  const [items, setItems] = useState<Item[]>(() => {
    const blocks = splitBlocks(initialBody);
    const boxes = reconcile(blocks, initialBoxes);
    return blocks.map((md, i) => ({ key: `b${i}`, md, box: boxes[i] }));
  });
  const itemsRef = useRef(items);
  const nextKey = useRef(items.length);
  const [active, setActive] = useState<Editor | null>(null);
  const [focusKey, setFocusKey] = useState<string>();
  const surface = useRef<HTMLDivElement>(null);

  const pendingTitle = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = useRef(false);
  const flush = (): Promise<unknown> => {
    clearTimeout(timer.current);
    const writes: Promise<unknown>[] = [];
    if (dirty.current) {
      dirty.current = false;
      writes.push(ws.repo.setPageCanvas(idRef.current, itemsRef.current.map((i) => i.md), itemsRef.current.map((i) => i.box)));
    }
    if (pendingTitle.current !== null) writes.push(ws.repo.setPageTitle(idRef.current, pendingTitle.current));
    pendingTitle.current = null;
    return Promise.all(writes);
  };
  const change = (fn: (prev: Item[]) => Item[]) => {
    itemsRef.current = fn(itemsRef.current);
    setItems(itemsRef.current);
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  };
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

  // Typing must not rebuild the boxes, so only the markdown in our list changes (the editors keep their own state).
  const onMd = (key: string, md: string) => change((p) => p.map((i) => (i.key === key ? { ...i, md } : i)));
  const onBox = (key: string, patch: Partial<Box>) => change((p) => p.map((i) => (i.key === key ? { ...i, box: { ...i.box, ...patch } } : i)));
  const onDelete = async (key: string) => {
    const it = itemsRef.current.find((i) => i.key === key);
    if (it?.md.trim() && !(await dialogs.confirm('Delete this text box and its contents?', { okLabel: 'Delete', danger: true }))) return;
    setActive(null);
    change((p) => (p.length > 1 ? p.filter((i) => i.key !== key) : p.map((i) => (i.key === key ? { ...i, md: '' } : i))));
  };
  const addBox = () => {
    const els = [...(surface.current?.querySelectorAll<HTMLElement>('.cblock') ?? [])];
    const bottom = els.length ? Math.max(...els.map((e) => e.offsetTop + e.offsetHeight)) / k : 0;
    const key = `b${nextKey.current++}`;
    const y = els.length ? bottom + 24 : 24;
    change((p) => [...p, { key, md: '', box: { x: itemsRef.current[0]?.box.x ?? 24, y, w: itemsRef.current[0]?.box.w ?? DEFAULT_W, h: 0 } }]);
    setFocusKey(key);
  };

  const shown = narrow ? [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x) : items;
  const extent = items.reduce((m, i) => ({ x: Math.max(m.x, i.box.x + i.box.w), y: Math.max(m.y, i.box.y + (i.box.h || estimateHeight(i.md))) }), { x: 0, y: 0 });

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
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, 800);
        }}
      />
      <TagBar ws={ws} pageId={pageId} />
      <div className="canvas">
        <div ref={surface} className="csurface" style={narrow ? undefined : { width: (extent.x + 200) * k, height: (extent.y + 300) * k }}>
          {shown.map((it) => (
            <Block key={it.key} item={it} stacked={narrow} k={k} focus={focusKey === it.key} ui={ui} onMd={onMd} onBox={onBox} onDelete={onDelete} onActive={setActive} />
          ))}
        </div>
      </div>
      <div className="bottombar">
        {active ? <Toolbar editor={active} onFiles={(f) => void ui.insert(active, f)} /> : <span className="muted pad">Click a text box to format it.</span>}
        <span className="grow" />
        <button className="ghost" onClick={addBox}>＋ Text box</button>
        <button className="ghost" title="Turn this page back into a normal page" onClick={() => void flush().then(() => ws.repo.setPageLayout(idRef.current, 'flow'))}>Canvas ⇄ Flow</button>
      </div>
    </div>
  );
}
