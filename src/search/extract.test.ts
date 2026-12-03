import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { JNoteDB } from '../store/db';
import { extractText, canExtract, officeXmlText } from './extract';
import { indexAttachments } from './indexer';

const zip = (files: Record<string, string>) => new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))]);

describe('extractText', () => {
  it('reads Word text, keeping paragraphs apart and decoding entities', async () => {
    const docx = zip({ 'word/document.xml': '<w:document><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:p><w:r><w:t>R&amp;D plan</w:t></w:r></w:p></w:document>', 'word/styles.xml': '<x>ignored</x>' });
    const r = await extractText(docx, 'Report.DOCX');
    expect(r).toEqual({ text: 'Hello R&D plan', method: 'docx' });
  });
  it('reads Excel shared strings and PowerPoint slides in order', async () => {
    const xlsx = zip({ 'xl/sharedStrings.xml': '<sst><si><t>Budget</t></si><si><t>Q4 forecast</t></si></sst>' });
    expect((await extractText(xlsx, 'a.xlsx'))?.text).toBe('Budget Q4 forecast');
    const pptx = zip({ 'ppt/slides/slide10.xml': '<p><a:t>ten</a:t></p>', 'ppt/slides/slide2.xml': '<p><a:t>two</a:t></p>' });
    expect((await extractText(pptx, 'a.pptx'))?.text).toBe('two ten');
  });
  it('reads plain text and strips tags from html; ignores unknown formats', async () => {
    expect((await extractText(new Blob(['a  b\nc']), 'n.txt'))?.text).toBe('a b c');
    expect((await extractText(new Blob(['<p>Hi <b>there</b></p>']), 'p.html'))?.text).toBe('Hi there');
    expect(await extractText(new Blob(['x']), 'movie.mp4')).toBeUndefined();
    expect(canExtract('movie.mp4')).toBe(false);
    expect(canExtract('scan.PNG')).toBe(true);
  });
  it('collapses Office xml to words', () => expect(officeXmlText('<si><t>a</t></si><si><t>b</t></si>')).toBe('a b'));
});

let n = 0;
describe('indexAttachments', () => {
  const put = (db: JNoteDB, name: string, blob: Blob) => db.blobs.put({ id: `P/${name}`, pageId: 'P', name, mime: blob.type, blob });

  it('reads each attachment once, retries failures, and skips OCR while offline', async () => {
    const db = new JNoteDB(`idx-${++n}`);
    await put(db, 'a.txt', new Blob(['alpha']));
    await put(db, 'bad.pdf', new Blob(['x']));
    await put(db, 'pic.png', new Blob(['x']));
    await put(db, 'clip.mp4', new Blob(['x']));
    const calls: string[] = [];
    const extract = async (b: Blob, name: string) => {
      calls.push(name);
      if (name === 'bad.pdf') throw new Error('corrupt');
      return { text: name === 'a.txt' ? await b.text() : 'ocr text', method: name === 'a.txt' ? ('text' as const) : ('ocr' as const) };
    };

    const r1 = await indexAttachments(db, { extract, online: () => false });
    expect(r1).toEqual({ read: 1, failed: 1 });
    expect(calls).toEqual(['a.txt', 'bad.pdf']); // picture waits for a connection; mp4 is not readable
    expect((await db.extracted.get('P/a.txt'))?.text).toBe('alpha');

    calls.length = 0;
    const r2 = await indexAttachments(db, { extract, online: () => true });
    expect(calls.sort()).toEqual(['bad.pdf', 'pic.png']); // a.txt is not read again
    expect(r2).toEqual({ read: 1, failed: 1 });
    expect((await db.extracted.get('P/pic.png'))?.text).toBe('ocr text');
  });
});
