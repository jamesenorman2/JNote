import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/core';
import type { NodeView } from '@tiptap/pm/view';
import { cleanCrop, type Crop } from '../../model/canvas';
import { parsePictureTitle, pictureTitle, type PictureLook } from '../../model/picture';
import type { ResolveAttachment } from './extensions';

const NONE: Crop = { l: 0, t: 0, r: 0, b: 0 };
/** Interface size relative to the 15px baseline that widths are stored in (see useScale in CanvasPage). */
const scale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 15 || 1;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement) => {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
};

/**
 * A picture in a normal page. Click it to select: drag the corner to resize (proportions kept), Crop to trim the edges,
 * Full width to undo the size, View to see it large. Size and crop are written to the image title (see model/picture),
 * so the picture file is never changed and Reset brings the whole picture back.
 */
export class PictureView implements NodeView {
  dom: HTMLElement;
  private frame: HTMLElement;
  private img: HTMLImageElement;
  private bar: HTMLElement;
  private corner: HTMLElement;
  private cropBox: HTMLElement | null = null;
  private keepImg: HTMLImageElement | null = null;
  private nat: { w: number; h: number } | null = null;
  private src = '';
  private look: PictureLook;
  private cropping: Crop | null = null;
  private live: number | null = null; // width while dragging the corner
  private onResize = () => this.render();

  constructor(private node: PMNode, private readonly editor: Editor, private readonly getPos: () => number | undefined, private readonly resolve?: ResolveAttachment) {
    this.look = parsePictureTitle(node.attrs.title as string | null);
    this.dom = el('div', 'pic');
    this.dom.contentEditable = 'false';
    this.frame = el('div', 'pic-frame', this.dom);
    this.img = el('img', '', this.frame);
    this.img.draggable = false;
    this.img.addEventListener('load', () => { this.nat = { w: this.img.naturalWidth, h: this.img.naturalHeight }; this.render(); });
    this.corner = el('div', 'pic-corner', this.frame);
    this.corner.title = 'Drag to resize';
    this.corner.addEventListener('pointerdown', (e) => this.startResize(e));
    this.bar = el('div', 'pic-bar', this.dom);
    this.dom.addEventListener('dblclick', () => this.view());
    window.addEventListener('resize', this.onResize);
    this.load();
    this.renderBar();
  }

  private load(): void {
    const src = String(this.node.attrs.src ?? '');
    if (src === this.src) return;
    this.src = src;
    this.img.alt = String(this.node.attrs.alt ?? '');
    if (src.startsWith('_attachments/') && this.resolve) {
      this.img.alt ||= 'Loading image…';
      void this.resolve(src).then((url) => {
        if (url) { this.img.src = url; if (this.keepImg) this.keepImg.src = url; }
        else this.img.alt = 'Image not available right now (it will load when you are online)';
      });
    } else this.img.src = src;
  }

  /** Width available in the page, in screen pixels. */
  private room(): number {
    return Math.max(80, this.dom.parentElement?.clientWidth || 600);
  }

  private render(): void {
    const k = scale();
    const saved = this.look.crop ?? NONE;
    const crop = this.cropping ?? saved;
    const sized = this.live ?? (this.look.w ? this.look.w * k : undefined);
    const plain = !sized && !this.look.crop && !this.cropping;
    this.dom.classList.toggle('sized', !plain);
    this.dom.classList.toggle('cropping', !!this.cropping);
    if (plain || !this.nat) {
      // Untouched picture: drawn by the normal page styles (full width at most).
      this.frame.removeAttribute('style');
      this.img.removeAttribute('style');
      this.cropBox?.remove();
      this.cropBox = null;
      return;
    }
    const visW = Math.min(this.room(), sized ?? this.nat.w * (1 - saved.l - saved.r));
    const fullW = visW / (1 - saved.l - saved.r);
    const fullH = fullW * (this.nat.h / this.nat.w);
    if (this.cropping) {
      Object.assign(this.frame.style, { width: `${fullW}px`, height: `${fullH}px`, marginLeft: `${-saved.l * fullW}px` });
      Object.assign(this.img.style, { width: `${fullW}px`, height: `${fullH}px`, left: '0px', top: '0px' });
      this.drawCropBox(crop, fullW, fullH);
    } else {
      Object.assign(this.frame.style, { width: `${visW}px`, height: `${fullH * (1 - crop.t - crop.b)}px`, marginLeft: '0px' });
      Object.assign(this.img.style, { width: `${fullW}px`, height: `${fullH}px`, left: `${-crop.l * fullW}px`, top: `${-crop.t * fullH}px` });
      this.cropBox?.remove();
      this.cropBox = null;
    }
  }

  private drawCropBox(c: Crop, fullW: number, fullH: number): void {
    if (!this.cropBox) {
      this.cropBox = el('div', 'crop-window', this.frame);
      const keep = el('div', 'crop-keep', this.cropBox);
      this.keepImg = el('img', '', keep);
      this.keepImg.draggable = false;
      this.keepImg.src = this.img.src;
      for (const edge of ['l', 't', 'r', 'b'] as const) {
        const h = el('div', `crop-edge ${edge}`, this.cropBox);
        h.addEventListener('pointerdown', (e) => this.startCrop(e, edge));
      }
    }
    Object.assign(this.cropBox.style, { left: `${c.l * fullW}px`, top: `${c.t * fullH}px`, right: `${c.r * fullW}px`, bottom: `${c.b * fullH}px` });
    Object.assign(this.keepImg!.style, { width: `${fullW}px`, height: `${fullH}px`, left: `${-c.l * fullW}px`, top: `${-c.t * fullH}px` });
  }

  private renderBar(): void {
    this.bar.replaceChildren();
    const btn = (label: string, run: () => void, cls = 'small') => {
      const b = el('button', cls, this.bar);
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); run(); });
    };
    if (this.cropping) {
      btn('Done', () => this.finishCrop(), 'primary small');
      btn('Reset', () => { this.cropping = { ...NONE }; this.render(); });
      btn('Cancel', () => { this.cropping = null; this.renderBar(); this.render(); }, 'ghost small');
    } else {
      btn('Crop', () => { if (!this.nat) return; this.cropping = { ...(this.look.crop ?? NONE) }; this.renderBar(); this.render(); });
      if (this.look.w) btn('Full width', () => this.commit({ ...this.look, w: undefined }), 'ghost small');
      btn('View', () => this.view(), 'ghost small');
    }
  }

  private view(): void {
    if (!this.img.src) return;
    const ev = new CustomEvent('jnote:view-picture', { bubbles: true, cancelable: true, detail: this.img.currentSrc || this.img.src });
    if (this.dom.dispatchEvent(ev)) window.open(this.img.src, '_blank');
  }

  private drag(down: PointerEvent, move: (dx: number, dy: number) => void, done: () => void): void {
    down.preventDefault();
    down.stopPropagation();
    const t = down.currentTarget as HTMLElement;
    t.setPointerCapture(down.pointerId);
    const sx = down.clientX, sy = down.clientY;
    const mv = (e: PointerEvent) => move(e.clientX - sx, e.clientY - sy);
    const up = () => { t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up); done(); };
    t.addEventListener('pointermove', mv);
    t.addEventListener('pointerup', up);
    t.addEventListener('pointercancel', up);
  }

  private startResize(down: PointerEvent): void {
    const start = this.frame.getBoundingClientRect().width;
    this.drag(down, (dx) => { this.live = Math.max(40, Math.min(this.room(), start + dx)); this.render(); }, () => {
      const w = this.live;
      this.live = null;
      if (w !== null) this.commit({ ...this.look, w: w / scale() });
    });
  }

  private startCrop(down: PointerEvent, edge: keyof Crop): void {
    const c0 = { ...(this.cropping ?? NONE) };
    const r = this.frame.getBoundingClientRect();
    this.drag(down, (dx, dy) => {
      const d = edge === 'l' ? dx / r.width : edge === 'r' ? -dx / r.width : edge === 't' ? dy / r.height : -dy / r.height;
      this.cropping = cleanCrop({ ...c0, [edge]: c0[edge] + d }) ?? { ...NONE };
      this.render();
    }, () => {});
  }

  private finishCrop(): void {
    if (!this.cropping || !this.nat) return;
    const saved = this.look.crop ?? NONE;
    const next = cleanCrop(this.cropping);
    // Keep the picture's scale: the shown width shrinks or grows by what was trimmed.
    const fullW = this.frame.getBoundingClientRect().width;
    const visW = fullW * (1 - (next?.l ?? 0) - (next?.r ?? 0));
    const keepsSize = !!this.look.w || !!saved.l || !!saved.r || !!next;
    this.cropping = null;
    this.commit({ ...this.look, crop: next, w: keepsSize ? visW / scale() : this.look.w });
  }

  private commit(look: PictureLook): void {
    const pos = this.getPos();
    if (typeof pos !== 'number') return;
    const title = pictureTitle(look);
    this.editor.view.dispatch(this.editor.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, title }));
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.look = parsePictureTitle(node.attrs.title as string | null);
    this.load();
    this.renderBar();
    this.render();
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('selected');
  }

  deselectNode(): void {
    this.dom.classList.remove('selected');
    if (this.cropping) { this.cropping = null; this.renderBar(); this.render(); }
  }

  /** The handles and buttons are ours; clicks on the picture itself still select it in the editor. */
  stopEvent(e: Event): boolean {
    const t = e.target as HTMLElement;
    return !!t.closest?.('.pic-bar, .pic-corner, .crop-edge') || (!!this.cropping && t.closest?.('.pic') === this.dom);
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
  }
}
