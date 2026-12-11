import { pagesToHtml, type PrintablePage } from './print';
import { APP_NAME } from '../brand';
import { parseAttachmentPath } from '../model/attachments';

const MAX_IMAGE = 3_000_000;
const MAX_TOTAL = 20_000_000;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * A self-contained snapshot of pages: one HTML document, pictures embedded, nothing that needs JNote or Drive access to view.
 * Returns the HTML and a list of things that could not be included (so the user can be told).
 */
export async function buildShareHtml(
  title: string,
  pages: PrintablePage[],
  get: (path: string, sectionId: string) => Promise<Blob | undefined>,
  now: Date = new Date(),
): Promise<{ html: string; skipped: string[] }> {
  const root = document.createElement('div');
  root.innerHTML = pagesToHtml(pages);
  const skipped: string[] = [];
  let total = 0;
  for (const article of Array.from(root.querySelectorAll<HTMLElement>('article[data-section]'))) {
    const section = article.dataset.section!;
    article.removeAttribute('data-section');
    for (const img of Array.from(article.querySelectorAll('img'))) {
      const src = img.getAttribute('src') ?? '';
      if (!parseAttachmentPath(src)) {
        if (!src.startsWith('data:')) img.replaceWith(Object.assign(document.createElement('em'), { textContent: `[picture: ${img.alt || 'linked image'}]` }));
        continue;
      }
      const blob = await get(src, section);
      if (!blob || blob.size > MAX_IMAGE || total + blob.size > MAX_TOTAL) {
        skipped.push(img.alt || src);
        img.replaceWith(Object.assign(document.createElement('em'), { textContent: `[picture not included: ${img.alt || 'image'}]` }));
        continue;
      }
      total += blob.size;
      img.setAttribute('src', await toDataUrl(blob));
    }
    // Links to other pages or attachments inside JNote would be dead for a reader: keep the words, drop the link.
    for (const a of Array.from(article.querySelectorAll('a'))) {
      const href = a.getAttribute('href') ?? '';
      if (!/^(https?:|mailto:)/i.test(href)) a.replaceWith(...Array.from(a.childNodes));
    }
  }
  const stamp = now.toISOString().slice(0, 10);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>` +
    `<style>body{font-family:Arial,sans-serif;color:#000;background:#fff;line-height:1.5}table{border-collapse:collapse}td,th{border:1px solid #000;padding:4px 8px}img{max-width:100%}.print-tags{color:#444}.snapshot{color:#444;font-size:10pt}</style></head><body>` +
    `<p class="snapshot">Read-only snapshot (${stamp}) from ${APP_NAME} It does not update when the notes change.</p>${root.innerHTML}</body></html>`;
  return { html, skipped };
}
