import { useEffect, useRef } from 'react';
import type { Nav } from '../../model/nav';
import { pathTo, type Index } from '../../model/tree';

/**
 * Back / Forward step through the pages opened (one history entry per page, keyed by its permanent meta id) and close an open
 * panel first (one entry per panel), instead of leaving the app. A blank render (page briefly not found while data reloads) is
 * never recorded: that once truncated forward history.
 */
export function useBackButton({ pageKey, overlayOpen, closeAll, ix, setNav, setMobilePane }: {
  pageKey: string;
  overlayOpen: boolean;
  closeAll: () => void;
  ix: Index;
  setNav: (f: (n: Nav) => Nav) => void;
  setMobilePane: (p: 'pages' | 'editor') => void;
}): void {
  const lastKey = useRef<string | null>(null);
  const skipPop = useRef(false);
  const ovPushed = useRef(false);
  const latest = useRef({ ix, overlayOpen, closeAll, setNav, setMobilePane });
  latest.current = { ix, overlayOpen, closeAll, setNav, setMobilePane };

  useEffect(() => {
    if (!pageKey) return; // the page is briefly not found while data reloads: not a navigation
    const entry = { jn: 1, page: pageKey };
    // Already on the history entry for this page (we got here with Back/Forward): nothing to record.
    if (lastKey.current !== null && history.state?.jn && !history.state.ov && history.state.page === pageKey) { lastKey.current = pageKey; return; }
    if (lastKey.current === null) history.replaceState(entry, ''); // first page shown: this is the starting entry
    else if (pageKey !== lastKey.current) {
      if (ovPushed.current && history.state?.ov) { history.replaceState(entry, ''); ovPushed.current = false; } // a panel's entry becomes the page's
      else history.pushState(entry, '');
    }
    lastKey.current = pageKey;
  }, [pageKey]);

  useEffect(() => {
    if (overlayOpen && !ovPushed.current) {
      history.pushState({ jn: 1, ov: 1, page: lastKey.current ?? '' }, '');
      ovPushed.current = true;
    } else if (!overlayOpen && ovPushed.current) {
      ovPushed.current = false;
      if (history.state?.ov) { skipPop.current = true; history.back(); }
    }
  }, [overlayOpen]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const { ix: cur, overlayOpen: open, closeAll: close, setNav: nav, setMobilePane: pane } = latest.current;
      if (skipPop.current) { skipPop.current = false; return; }
      if (open) { ovPushed.current = false; close(); return; } // Back closes the open panel first
      const target = (e.state as { page?: string } | null)?.page ?? '';
      if (target === (lastKey.current ?? '')) return;
      if (!target) {
        nav((n) => ({ ...n, page: undefined }));
      } else {
        const node = [...cur.byId.values()].find((n) => n.kind === 'page' && (n.meta?.id === target || n.id === target));
        if (!node) return;
        const path = pathTo(cur, node.id).slice(0, -1).map((x) => x.id);
        nav((n) => ({ open: [...new Set([...n.open, ...path])], folder: n.folder, page: node.id }));
      }
      pane(target ? 'editor' : 'pages');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
}
