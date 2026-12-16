import { Editor } from '@tiptap/core';
import { editorExtensions } from '../ui/editor/extensions';
import { parseAttachmentPath } from '../model/attachments';

export interface PrintablePage {
  title: string;
  tags: string[];
  body: string;
  /** Section folder id, needed to fetch attachments that are not on this device yet. */
  sectionId: string;
  /** 0 = page, 1+ = subpage */
  level: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Markdown to HTML, using the same editor schema as the app so tables and task lists look the same. */
export function markdownToHtml(md: string): string {
  const editor = new Editor({ extensions: editorExtensions(), content: md, contentType: 'markdown' });
  const html = editor.getHTML();
  editor.destroy();
  return html;
}

export function pagesToHtml(pages: PrintablePage[]): string {
  return pages
    .map((p, i) => {
      const tags = p.tags.length ? `<p class="print-tags">${p.tags.map((t) => `#${esc(t)}`).join(' ')}</p>` : '';
      const level = Math.min(p.level, 2);
      return `<article class="print-page${i === 0 ? ' first' : ''}" data-section="${esc(p.sectionId)}">` +
        `<h1 class="print-title lvl${level}">${esc(p.title)}</h1>${tags}${markdownToHtml(p.body)}</article>`;
    })
    .join('\n');
}

/** Point attachment images at the bytes we have (on this device or fetched from Drive). */
export async function resolveImages(
  root: ParentNode,
  get: (path: string, sectionId: string) => Promise<Blob | undefined>,
): Promise<string[]> {
  const urls: string[] = [];
  for (const article of Array.from(root.querySelectorAll<HTMLElement>('article[data-section]'))) {
    const section = article.dataset.section!;
    for (const img of Array.from(article.querySelectorAll('img'))) {
      const src = img.getAttribute('src') ?? '';
      if (!parseAttachmentPath(src)) continue;
      const blob = await get(src, section);
      if (blob) {
        const url = URL.createObjectURL(blob);
        urls.push(url);
        img.setAttribute('src', url);
      } else {
        img.replaceWith(Object.assign(document.createElement('em'), { textContent: `[image not available offline: ${img.alt || src}]` }));
      }
    }
  }
  return urls;
}

/** Show the pages in a print-only layer and open the browser's print dialog (choose "Save as PDF" there for a PDF). */
export async function printPages(
  pages: PrintablePage[],
  get: (path: string, sectionId: string) => Promise<Blob | undefined>,
): Promise<void> {
  const host = document.createElement('div');
  host.id = 'print-root';
  host.innerHTML = pagesToHtml(pages);
  document.body.appendChild(host);
  const urls = await resolveImages(host, get);
  await Promise.all(
    Array.from(host.querySelectorAll('img')).map((img) => (img.complete ? undefined : new Promise<void>((r) => { img.onload = img.onerror = () => r(); }))),
  );
  const cleanup = () => {
    host.remove();
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}
