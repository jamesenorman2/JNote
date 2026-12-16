import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import type { Workspace } from '../../auth/session';
import { cleanCrop, DEFAULT_W, estimateHeight, pictureMd, pictureOf, reconcile, splitBlocks, type Box, type Crop } from '../../model/canvas';
import { ContextMenu } from '../common/ContextMenu';
import type { MenuItem } from '../common/Menu';
import { editorExtensions } from './extensions';
import { TagBar } from './TagBar';
import { Toolbar } from './Toolbar';
import { useAttachmentUi } from './useAttachmentUi';
import { dialogs } from '../common/dialogs';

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

/**
 * A picture on its own on the canvas. Drag it to move, drag the corner to resize (proportions kept), or Crop: drag the
 * edges in to trim. Cropping only hides parts of the picture (the trims are stored on the box); the file is never changed.
 */
function PictureBlock({ item, stacked, k, selected, ui, onSelect, onBox, onDelete }: {
  item: Item; stacked: boolean; k: number; selected: boolean; ui: ReturnType<typeof useAttachmentUi>;
  onSelect: (key: string | undefined) => void; onBox: (key: string, patch: Partial<Box>) => void; onDelete: (key: string) => void;
}) {
  const pic = pictureOf(item.md)!;
  const [url, setUrl] = useState<string>();
  const [nat, setNat] = useState<{ w: number; h: number }>();
  const [cropping, setCropping] = useState<Crop | null>(null);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void ui.resolve(pic.src).then((u) => live && setUrl(u));
    return () => { live = false; };
  }, [pic.src]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!selected) setCropping(null); }, [selected]);

  // On phones the canvas is a single column: pictures take the column's width.
  const [avail, setAvail] = useState(0);
  useEffect(() => {
    const parent = el.current?.parentElement;
    if (!stacked || !parent) return;
    const ro = new ResizeObserver(() => setAvail(parent.clientWidth));
    ro.observe(parent);
    return () => ro.disconnect();
  }, [stacked]);
  const saved = item.box.crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const crop = cropping ?? saved;
  // Width on screen of the part shown; the whole picture is drawn at the same scale (and shown whole while cropping).
  const shownW = stacked && avail ? Math.min(avail, item.box.w * k) : item.box.w * k;
  const fullW = shownW / (1 - saved.l - saved.r);
  const ratio = nat ? nat.h / nat.w : 0.75;
  const fullH = fullW * ratio;
  const frameW = cropping ? fullW : shownW;
  const frameH = cropping ? fullH : fullH * (1 - crop.t - crop.b);

  /** Pointer drag helper: calls `move` with the distance moved, in screen pixels. */
  const dragging = (down: React.PointerEvent, move: (dx: number, dy: number) => void, done?: () => void) => {
    down.preventDefault();
    down.stopPropagation();
    const target = down.currentTarget as HTMLElement;
    target.setPointerCapture(down.pointerId);
    const sx = down.clientX, sy = down.clientY;
    const mv = (e: PointerEvent) => move(e.clientX - sx, e.clientY - sy);
    const up = () => { target.removeEventListener('pointermove', mv); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up); done?.(); };
    target.addEventListener('pointermove', mv);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  const startMove = (down: React.PointerEvent) => {
    onSelect(item.key);
    if (stacked || cropping || down.button > 0) return;
    const b = item.box;
    dragging(down, (dx, dy) => onBox(item.key, { x: Math.max(0, b.x + dx / k), y: Math.max(0, b.y + dy / k) }));
  };
  const startResize = (down: React.PointerEvent) => {
    const w = item.box.w;
    dragging(down, (dx) => onBox(item.key, { w: Math.max(40, w + dx / k) }));
  };
  const startCropEdge = (edge: keyof Crop) => (down: React.PointerEvent) => {
    const c0 = crop;
    dragging(down, (dx, dy) => {
      const d = edge === 'l' ? dx / fullW : edge === 'r' ? -dx / fullW : edge === 't' ? dy / fullH : -dy / fullH;
      setCropping(cleanCrop({ ...c0, [edge]: c0[edge] + d }) ?? { l: 0, t: 0, r: 0, b: 0 });
    });
  };
  const finishCrop = () => {
    if (!cropping) return;
    const next = cleanCrop(cropping);
    // Keep the picture's scale: the box narrows or widens by what was trimmed.
    const w = (fullW * (1 - (next?.l ?? 0) - (next?.r ?? 0))) / k;
    const dx = ((next?.l ?? 0) - saved.l) * fullW / k;
    const dy = ((next?.t ?? 0) - saved.t) * fullH / k;
    onBox(item.key, { crop: next, w: stacked ? item.box.w : Math.max(40, w), x: Math.max(0, item.box.x + dx), y: Math.max(0, item.box.y + dy) });
    setCropping(null);
  };

  const imgStyle: React.CSSProperties = cropping
    ? { width: fullW, height: fullH, left: 0, top: 0 }
    : { width: fullW, height: fullH, left: -crop.l * fullW, top: -crop.t * fullH };
  return (
    <div
      ref={el}
      className={`cpicture${stacked ? ' stacked' : ''}${selected ? ' selected' : ''}${cropping ? ' cropping' : ''}`}
      data-key={item.key}
      style={stacked ? undefined : { left: item.box.x * k - (cropping ? saved.l * fullW : 0), top: item.box.y * k - (cropping ? saved.t * fullH : 0) }}
    >
      <div className="cpic-frame" style={{ width: frameW, height: frameH }} onPointerDown={startMove}>
        {url ? <img src={url} alt={pic.alt} draggable={false} style={imgStyle} onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} /> : <span className="muted pad">Loading picture…</span>}
        {cropping && (
          <div className="crop-window" style={{ left: crop.l * fullW, top: crop.t * fullH, right: crop.r * fullW, bottom: crop.b * fullH }}>
            <div className="crop-keep">{url && <img src={url} alt="" draggable={false} style={{ width: fullW, height: fullH, left: -crop.l * fullW, top: -crop.t * fullH }} />}</div>
            {(['l', 't', 'r', 'b'] as const).map((e) => <div key={e} className={`crop-edge ${e}`} onPointerDown={startCropEdge(e)} aria-label="Drag to crop" />)}
          </div>
        )}
        {selected && !cropping && !stacked && <div className="cresize corner" onPointerDown={startResize} title="Drag to resize" />}
      </div>
      {selected && (
        <div className="cpic-bar" onPointerDown={(e) => e.stopPropagation()}>
          {cropping ? (
            <>
              <button className="primary small" onClick={finishCrop}>Done</button>
              <button className="small" onClick={() => setCropping({ l: 0, t: 0, r: 0, b: 0 })}>Reset</button>
              <button className="ghost small" onClick={() => setCropping(null)}>Cancel</button>
            </>
          ) : (
            <>
              <button className="small" onClick={() => setCropping(item.box.crop ?? { l: 0, t: 0, r: 0, b: 0 })}>Crop</button>
              <button className="ghost small" onClick={() => void ui.open(pic.src)}>Open</button>
              <button className="ghost small" onClick={() => onDelete(item.key)}>Delete</button>
            </>
          )}
        </div>
      )}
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
    const what = it && pictureOf(it.md) ? 'Delete this picture from the page?' : 'Delete this text box and its contents?';
    if (it?.md.trim() && !(await dialogs.confirm(what, { okLabel: 'Delete', danger: true }))) return;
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

  // ---- pictures, paste and the canvas menu (right-click on a computer, press and hold on a phone) ----
  const [selected, setSelected] = useState<string>();
  const [menu, setMenu] = useState<{ x: number; y: number; at: { x: number; y: number } }>();
  const lastPoint = useRef<{ x: number; y: number } | undefined>(undefined);
  /** Screen point -> canvas position (baseline pixels), or below everything when there is no point. */
  const canvasPoint = (clientX?: number, clientY?: number) => {
    const r = surface.current?.getBoundingClientRect();
    if (!r || clientX === undefined || clientY === undefined || narrow) {
      const els = [...(surface.current?.querySelectorAll<HTMLElement>('.cblock, .cpicture') ?? [])];
      return { x: itemsRef.current[0]?.box.x ?? 24, y: els.length ? Math.max(...els.map((e) => e.offsetTop + e.offsetHeight)) / k + 24 : 24 };
    }
    return { x: Math.max(0, (clientX - r.left) / k), y: Math.max(0, (clientY - r.top) / k) };
  };
  const addAt = (at: { x: number; y: number }, md: string, w = DEFAULT_W) => {
    const key = `b${nextKey.current++}`;
    change((p) => {
      // A canvas whose only box is still empty: replace that box instead of leaving an empty one behind.
      const rest = p.length === 1 && !p[0].md.trim() ? [] : p;
      return [...rest, { key, md, box: { x: at.x, y: at.y, w, h: 0 } }];
    });
    return key;
  };
  const addPictures = async (files: File[], at: { x: number; y: number }) => {
    let y = at.y;
    for (const f of files) {
      const path = await ws.attachments.add(idRef.current, f, f.name || 'pasted-image.png');
      const name = decodeURIComponent(path.split('/').pop()!);
      let w = 480;
      try {
        const bmp = await createImageBitmap(f);
        w = Math.max(80, Math.min(640, bmp.width));
        const key = addAt({ x: at.x, y }, pictureMd(name, path), w);
        setSelected(key);
        y += (bmp.height * w) / bmp.width + 24;
        bmp.close();
      } catch {
        setSelected(addAt({ x: at.x, y }, pictureMd(name, path), w));
        y += 360;
      }
    }
  };
  const addText = (text: string, at: { x: number; y: number }) => {
    const key = addAt(at, text.trim());
    setFocusKey(key);
  };
  /** Paste from the clipboard at a point: pictures become picture boxes, text a new text box. */
  const pasteAt = async (at: { x: number; y: number }) => {
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      let text = '';
      for (const it of items) {
        const img = it.types.find((t) => t.startsWith('image/'));
        if (img) {
          const blob = await it.getType(img);
          files.push(new File([blob], `pasted-image.${img.split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`, { type: img }));
        } else if (!text && it.types.includes('text/plain')) text = await (await it.getType('text/plain')).text();
      }
      if (files.length) return void (await addPictures(files, at));
      if (text.trim()) return addText(text, at);
      void dialogs.notify('There is nothing to paste: copy a picture or some text first.');
    } catch {
      try {
        const text = await navigator.clipboard.readText();
        if (text.trim()) return addText(text, at);
      } catch { /* blocked */ }
      void dialogs.notify('The browser did not allow reading the clipboard here. Click the canvas and press Ctrl+V (on a phone: tap inside a text box, hold, then Paste), or use "Picture from file".');
    }
  };
  const pickPicturesAt = (at: { x: number; y: number }) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => { const f = [...(input.files ?? [])]; if (f.length) void addPictures(f, at); };
    input.click();
  };
  const menuItems = (at: { x: number; y: number }): MenuItem[] => [
    { label: 'Paste here', onClick: () => void pasteAt(at) },
    { label: 'Text box here', onClick: () => setFocusKey(addAt(at, '')) },
    { label: 'Picture from file here…', onClick: () => pickPicturesAt(at) },
  ];
  const onEmpty = (e: { target: EventTarget | null }) => {
    const t = e.target as HTMLElement;
    return t === surface.current || t.classList?.contains('canvas');
  };
  // Ctrl+V while no text box has the cursor: paste onto the canvas where the pointer last was.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, [contenteditable="true"]')) return;
      if (!surface.current?.isConnected) return;
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!files.length && !text.trim()) return;
      e.preventDefault();
      const at = lastPoint.current ?? canvasPoint();
      if (files.length) void addPictures(files, at);
      else addText(text, at);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | undefined>(undefined);
  const surfaceDown = (e: React.PointerEvent) => {
    if (!onEmpty(e)) return;
    setSelected(undefined);
    (document.activeElement as HTMLElement | null)?.blur?.();
    lastPoint.current = canvasPoint(e.clientX, e.clientY);
    if (e.pointerType === 'mouse') return;
    // Press and hold (phones and tablets) opens the same menu as right-click.
    const { clientX: x, clientY: y } = e;
    clearTimeout(hold.current?.timer);
    hold.current = { x, y, timer: setTimeout(() => { hold.current = undefined; navigator.vibrate?.(10); setMenu({ x, y, at: canvasPoint(x, y) }); }, 500) };
  };
  const surfaceMove = (e: React.PointerEvent) => {
    if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 10) { clearTimeout(hold.current.timer); hold.current = undefined; }
  };
  const surfaceUp = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = undefined; } };
  const closeMenu = useCallback(() => setMenu(undefined), []);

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
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.at)} onClose={closeMenu} />}
      <div
        className="canvas"
        onContextMenu={(e) => { if (!onEmpty(e)) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, at: canvasPoint(e.clientX, e.clientY) }); }}
        onPointerDown={surfaceDown}
        onPointerMove={surfaceMove}
        onPointerUp={surfaceUp}
        onPointerCancel={surfaceUp}
      >
        <div ref={surface} className="csurface" style={narrow ? undefined : { width: (extent.x + 200) * k, height: (extent.y + 300) * k }}>
          {shown.map((it) => pictureOf(it.md) ? (
            <PictureBlock key={it.key} item={it} stacked={narrow} k={k} selected={selected === it.key} ui={ui} onSelect={setSelected} onBox={onBox} onDelete={onDelete} />
          ) : (
            <Block key={it.key} item={it} stacked={narrow} k={k} focus={focusKey === it.key} ui={ui} onMd={onMd} onBox={onBox} onDelete={onDelete} onActive={setActive} />
          ))}
        </div>
      </div>
      <div className="bottombar">
        {active ? <Toolbar editor={active} onFiles={(f) => void ui.insert(active, f)} /> : <span className="muted pad">Click a text box to format it.</span>}
        <span className="grow" />
        <button className="ghost" onClick={addBox}>＋ Text box</button>
        <button className="ghost" onClick={() => pickPicturesAt(canvasPoint())}>＋ Picture</button>
        <button className="ghost" title="Turn this page back into a normal page" onClick={() => void flush().then(() => ws.repo.setPageLayout(idRef.current, 'flow'))}>Canvas ⇄ Flow</button>
      </div>
    </div>
  );
}
