import { describe, expect, it } from 'vitest';
import { DriveClient, FOLDER_MIME, quote } from './client';
import { ensureJNoteRoot, README_FOR_AI, README_FOR_AI_NAME, STANDARD_FOLDERS } from './bootstrap';

interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  content?: string;
}

/** Tiny in-memory stand-in for the Drive v3 endpoints JNote uses. */
function fakeDrive(seed: FakeFile[] = []) {
  const files = [...seed];
  let n = 0;
  const calls: string[] = [];

  const unq = (s: string) => s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

    if (url.pathname.endsWith('/files') && method === 'GET') {
      const q = url.searchParams.get('q')!;
      const parent = unq(/^'((?:[^'\\]|\\.)*)' in parents/.exec(q)![1]);
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q);
      const folderOnly = q.includes(`mimeType = '${FOLDER_MIME}'`);
      const hits = files.filter(
        (f) =>
          f.parents.includes(parent) &&
          (!name || f.name === unq(name[1])) &&
          (!folderOnly || f.mimeType === FOLDER_MIME),
      );
      return json({ files: hits.map(({ id, name, mimeType }) => ({ id, name, mimeType })) });
    }
    const one = /\/files\/([^/?]+)$/.exec(url.pathname);
    if (one && method === 'GET' && url.searchParams.get('alt') === 'media') {
      const f = files.find((x) => x.id === one[1]);
      return new Response(f?.content ?? '', { status: f ? 200 : 404 });
    }
    if (one && method === 'PATCH' && url.pathname.startsWith('/upload')) {
      const f = files.find((x) => x.id === one[1])!;
      f.content = String(init!.body);
      return json({ id: f.id, name: f.name, mimeType: f.mimeType });
    }
    if (url.pathname.endsWith('/files') && method === 'POST' && url.pathname.startsWith('/upload')) {
      const body = String(init!.body);
      const meta = JSON.parse(body.split('\r\n\r\n')[1].split('\r\n--')[0]);
      const f = { id: `f${++n}`, ...meta, content: body };
      files.push(f);
      return json(f);
    }
    if (url.pathname.endsWith('/files') && method === 'POST') {
      const meta = JSON.parse(String(init!.body));
      const f = { id: `f${++n}`, ...meta };
      files.push(f);
      return json(f);
    }
    return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 });
  }) as typeof fetch;

  return { files, calls, client: new DriveClient(async () => 'token', fetchImpl) };
}

const loc = { parentFolder: '0 - Ai Brain', folder: 'JNote' };

describe('quote', () => {
  it('escapes quotes and backslashes for Drive queries', () => {
    expect(quote("James's \\notes")).toBe("'James\\'s \\\\notes'");
  });
});

describe('ensureJNoteRoot', () => {
  it('uses the existing parent folder and creates JNote with its standard layout', async () => {
    const d = fakeDrive([{ id: 'ai', name: '0 - Ai Brain', mimeType: FOLDER_MIME, parents: ['root'] }]);
    const r = await ensureJNoteRoot(d.client, loc);

    expect(r.parent.id).toBe('ai');
    expect(r.root.name).toBe('JNote');
    expect(r.created).not.toContain('0 - Ai Brain');
    expect(r.created).toContain('0 - Ai Brain/JNote');
    expect(r.created).toContain(`JNote/${README_FOR_AI_NAME}`);

    const folderIn = (parentId: string, name: string) =>
      d.files.find((f) => f.parents.includes(parentId) && f.name === name && f.mimeType === FOLDER_MIME);
    const jnote = folderIn('ai', 'JNote')!;
    const dotJnote = folderIn(jnote.id, '.jnote')!;
    expect(folderIn(jnote.id, 'Inbox')).toBeTruthy();
    expect(folderIn(jnote.id, 'Daily')).toBeTruthy();
    for (const sub of ['trash', 'extracted', 'import-report', 'archive']) {
      expect(folderIn(dotJnote.id, sub), sub).toBeTruthy();
    }
    expect(d.files.find((f) => f.name === README_FOR_AI_NAME)?.parents).toEqual([jnote.id]);
  });

  it('is idempotent: a second run creates nothing', async () => {
    const d = fakeDrive([{ id: 'ai', name: '0 - Ai Brain', mimeType: FOLDER_MIME, parents: ['root'] }]);
    await ensureJNoteRoot(d.client, loc);
    const count = d.files.length;
    const second = await ensureJNoteRoot(d.client, loc);
    expect(second.created).toEqual([]);
    expect(d.files.length).toBe(count);
    expect(d.files.length).toBe(1 + 1 + STANDARD_FOLDERS.length + 1);
  });

  it('refreshes an out-of-date README-for-AI but leaves a current one alone', async () => {
    const d = fakeDrive([
      { id: 'ai', name: '0 - Ai Brain', mimeType: FOLDER_MIME, parents: ['root'] },
      { id: 'jn', name: 'JNote', mimeType: FOLDER_MIME, parents: ['ai'] },
      { id: 'rd', name: README_FOR_AI_NAME, mimeType: 'text/markdown', parents: ['jn'], content: '# old instructions' },
    ]);
    const first = await ensureJNoteRoot(d.client, loc);
    expect(first.created).toContain(`JNote/${README_FOR_AI_NAME} (updated)`);
    expect(d.files.find((f) => f.id === 'rd')!.content).toBe(README_FOR_AI);
    expect(d.files.find((f) => f.id === 'rd')!.content).toContain('<!-- block -->');
    const second = await ensureJNoteRoot(d.client, loc);
    expect(second.created).toEqual([]);
  });

  it('creates the parent folder if it is missing', async () => {
    const d = fakeDrive();
    const r = await ensureJNoteRoot(d.client, loc);
    expect(r.created[0]).toBe('0 - Ai Brain');
  });

  it('surfaces Drive errors with the API message', async () => {
    const client = new DriveClient(
      async () => 't',
      (async () =>
        new Response(JSON.stringify({ error: { message: 'Insufficient permissions' } }), {
          status: 403,
        })) as typeof fetch,
    );
    await expect(ensureJNoteRoot(client, loc)).rejects.toThrow('Drive API 403: Insufficient permissions');
  });
});
