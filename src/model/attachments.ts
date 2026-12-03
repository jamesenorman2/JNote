/** Folder inside a section that holds attachments: `<section>/_attachments/<pageId>/<file>`. */
export const ATTACHMENTS_DIR = '_attachments';

/** Relative path used in page Markdown. */
export const attachmentPath = (pageId: string, name: string): string => `${ATTACHMENTS_DIR}/${pageId}/${name}`;

const REF = new RegExp(`^${ATTACHMENTS_DIR}/([^/]+)/([^/]+)$`);

export function parseAttachmentPath(path: string): { pageId: string; name: string } | null {
  const m = REF.exec(path);
  if (!m) return null;
  try {
    return { pageId: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) };
  } catch {
    return null;
  }
}

/** Every attachment path mentioned in a page body. */
export function attachmentRefs(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(new RegExp(`\\(\\s*<?(${ATTACHMENTS_DIR}/[^)>\\s]+)>?`, 'g'))) out.add(m[1]);
  return [...out];
}

/** Safe file name: letters, digits, dot, dash, underscore. Keeps the extension. */
export function safeFileName(name: string, fallback = 'file'): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot).replace(/[^\p{L}\p{N}.]/gu, '') : '';
  const base = (dot > 0 && ext ? name.slice(0, dot) : name)
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || fallback}${ext}`;
}

export function uniqueFileName(name: string, taken: Iterable<string>): string {
  const set = new Set([...taken].map((n) => n.toLowerCase()));
  if (!set.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const c = `${base}-${i}${ext}`;
    if (!set.has(c.toLowerCase())) return c;
  }
}

export const isImageName = (name: string): boolean => /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name);

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  svg: 'image/svg+xml', pdf: 'application/pdf', txt: 'text/plain', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  mp4: 'video/mp4', zip: 'application/zip', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const mimeFor = (name: string): string => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
