import { useRef } from 'react';
import type { Nav } from '../../model/nav';
import { neighbour } from '../../model/overview';
import type { PageRow } from '../../model/tree';
import type { NodeRec } from '../../store/db';

/**
 * Previous / next page within the open page's folder, in library order (sub-pages included): for the page bar buttons,
 * Alt+↑/↓ (`stepRef`), and a phone swipe across the page (not while selecting text, or on canvas pages, pictures and inputs).
 */
export function usePageStepping({ pageRows, page, enabled, setNav }: {
  pageRows: PageRow[];
  page?: NodeRec;
  enabled: boolean;
  setNav: (f: (n: Nav) => Nav) => void;
}) {
  const list = pageRows.map((p) => p.node);
  const prevPage = page ? neighbour(list, page.id, -1) : undefined;
  const nextPage = page ? neighbour(list, page.id, 1) : undefined;
  const stepRef = useRef<(d: 1 | -1) => boolean>(() => false);
  stepRef.current = (d) => {
    const to = enabled ? (d < 0 ? prevPage : nextPage) : undefined;
    if (!to) return false;
    setNav((n) => ({ open: n.open, folder: n.folder, page: to.id }));
    return true;
  };

  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    const el = e.target as HTMLElement;
    swipe.current = e.touches.length === 1 && !el.closest('.canvas, img, .pic-frame, input, textarea, .ftabs, .bottombar') ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s0 = swipe.current;
    swipe.current = null;
    if (!s0 || window.innerWidth > 760) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s0.x, dy = t.clientY - s0.y;
    if (Math.abs(dx) < 90 || Math.abs(dy) > 45 || Date.now() - s0.t > 600) return;
    if (window.getSelection()?.toString()) return;
    stepRef.current(dx < 0 ? 1 : -1);
  };
  return { prevPage, nextPage, stepRef, touch: enabled ? { onTouchStart, onTouchEnd } : {} };
}
