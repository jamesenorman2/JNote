import { strFromU8, unzipSync } from 'fflate';

export interface Extracted {
  text: string;
  /** How it was read, for the record. */
  method: 'text' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'ocr';
}

const MAX_CHARS = 500_000;
const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'log', 'rtf']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp']);

export const canExtract = (name: string) => TEXT_EXT.has(ext(name)) || IMAGE_EXT.has(ext(name)) || ['pdf', 'docx', 'xlsx', 'pptx'].includes(ext(name));
export const isOcrName = (name: string) => IMAGE_EXT.has(ext(name));

const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');

/** Text runs from Office XML: `<w:t>`, `<a:t>`, `<t>`; paragraph and row ends become spaces so words stay apart. */
export function officeXmlText(xml: string): string {
  return decode(
    xml
      .replace(/<\/(?:w:p|a:p|row|si)>/g, ' ')
      .replace(/<(?:w:tab|w:br)\s*\/>/g, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

async function zipText(blob: Blob, pick: (path: string) => boolean): Promise<string> {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()), { filter: (f) => pick(f.name) });
  return Object.keys(files)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((n) => officeXmlText(strFromU8(files[n])))
    .join(' ');
}

async function pdfText(blob: Blob): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const parts: string[] = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, 300); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      parts.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
      if (parts.join(' ').length > MAX_CHARS) break;
    }
  } finally {
    await doc.cleanup();
  }
  return parts.join('\n');
}

async function ocrText(blob: Blob): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const { data } = await worker.recognize(blob);
    return data.text;
  } finally {
    await worker.terminate();
  }
}

/** Read the text out of an attachment. Returns undefined for formats we cannot read. Throws if reading fails. */
export async function extractText(blob: Blob, name: string): Promise<Extracted | undefined> {
  const e = ext(name);
  let r: Extracted | undefined;
  if (TEXT_EXT.has(e)) {
    const raw = await blob.text();
    r = { text: e === 'html' || e === 'htm' || e === 'xml' ? officeXmlText(raw) : raw, method: 'text' };
  } else if (e === 'docx') r = { text: await zipText(blob, (p) => p === 'word/document.xml' || /^word\/(?:header|footer|footnotes)\d*\.xml$/.test(p)), method: 'docx' };
  else if (e === 'pptx') r = { text: await zipText(blob, (p) => /^ppt\/(?:slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(p)), method: 'pptx' };
  else if (e === 'xlsx') r = { text: await zipText(blob, (p) => p === 'xl/sharedStrings.xml'), method: 'xlsx' };
  else if (e === 'pdf') r = { text: await pdfText(blob), method: 'pdf' };
  else if (IMAGE_EXT.has(e)) r = { text: await ocrText(blob), method: 'ocr' };
  if (r) r.text = r.text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
  return r;
}
