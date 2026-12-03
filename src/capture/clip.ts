export interface CaptureParams {
  title?: string;
  url?: string;
  text?: string;
}

const URL_RE = /https?:\/\/[^\s<>"')]+/i;

/** Reads /capture?title=&url=&text= (bookmarklet, Android share sheet, iOS Shortcut). Null if this is not a capture visit. */
export function parseCapture(pathname: string, search: string): CaptureParams | null {
  if (pathname.replace(/\/+$/, '') !== '/capture') return null;
  const q = new URLSearchParams(search);
  let url = q.get('url')?.trim() || undefined;
  let text = q.get('text')?.trim() || undefined;
  // Android apps often put the link inside the shared text and leave `url` empty.
  if (!url && text) {
    const m = URL_RE.exec(text);
    if (m) {
      url = m[0];
      text = text.replace(m[0], '').trim() || undefined;
    }
  }
  return { title: q.get('title')?.trim() || undefined, url, text };
}

export function hostOf(url?: string): string | undefined {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : undefined;
  } catch {
    return undefined;
  }
}

/** A web clip as a page: link first, the selected text quoted, tagged "clip". */
export function clipToPage(c: CaptureParams, now = new Date()) {
  const host = hostOf(c.url);
  const title = (c.title || host || c.text?.split('\n')[0].slice(0, 60) || 'Web clip').slice(0, 120);
  const lines: string[] = [];
  if (c.url) lines.push(`[${(c.title || c.url).replace(/[[\]]/g, ' ')}](${c.url.replace(/\)/g, '%29')})`, '');
  if (c.text) lines.push(...c.text.split('\n').map((l) => `> ${l}`.trimEnd()), '');
  lines.push(`*Clipped ${now.toISOString().slice(0, 10)}${host ? ` from ${host}` : ''}*`, '');
  return { title, body: lines.join('\n'), tags: ['clip'], extra: c.url ? { source: c.url } : {} };
}

/** The link to drag to the bookmarks bar. It opens a small window that saves the page (and any selected text) to the Inbox. */
export function bookmarklet(origin: string): string {
  const code =
    `(function(){var s=String(window.getSelection()||'').slice(0,6000);` +
    `var u=${JSON.stringify(origin)}+'/capture?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&text='+encodeURIComponent(s);` +
    `window.open(u,'jnote-capture','width=440,height=260');})();`;
  return `javascript:${encodeURIComponent(code)}`;
}
