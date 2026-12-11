import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePage } from '../../src/model/page';

const code = readFileSync(new URL('./gmail-to-jnote.gs', import.meta.url), 'utf8');

/** The script, loaded with fake Google services. */
function load(env: Record<string, unknown>) {
  return new Function(...Object.keys(env), `${code}\nreturn { threadToPage, captureLabelledEmail, newId, safeFileName };`)(...Object.values(env)) as {
    threadToPage: (t: unknown, id: string, now: Date) => { title: string; fileName: string; content: string };
    captureLabelledEmail: () => void;
    newId: () => string;
    safeFileName: (s: string, f: string) => string;
  };
}

describe('gmail-to-jnote.gs', () => {
  const lib = load({});

  it('makes ids in the same format as JNote page ids', () => {
    const id = lib.newId();
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(lib.newId()).not.toBe(id);
  });

  it('builds a page JNote can read: header, escaped body, quoted history dropped, attachment links', () => {
    const t = {
      subject: 'Re: Quote: "boiler" # 2',
      messages: [
        { from: 'Sam <sam@x.io>', to: 'me@x.io', date: new Date('2026-12-01T09:30:00Z'), body: '# Not a heading\n- not a list\nPlease see attached.', attachments: [{ name: 'quote.pdf', storedName: 'quote.pdf', isImage: false }, { name: 'site photo.png', storedName: 'site photo.png', isImage: true }] },
        { from: 'me@x.io', to: 'sam@x.io', date: new Date('2026-12-02T10:00:00Z'), body: 'Thanks!\n> quoted old text\nSpeak soon', attachments: [] },
      ],
    };
    const p = lib.threadToPage(t, '01JE5K0000000000000000ABCD', new Date('2026-12-03T00:00:00Z'));
    expect(p.fileName).toBe('Re Quote boiler # 2.md');
    const parsed = parsePage(p.content);
    expect(parsed.hadFrontMatter).toBe(true);
    expect(parsed.meta).toMatchObject({ id: '01JE5K0000000000000000ABCD', title: 'Re: Quote: "boiler" # 2', tags: ['email'], layout: 'flow' });
    expect(parsed.body).toContain('\\# Not a heading');
    expect(parsed.body).toContain('\\- not a list');
    expect(parsed.body).toContain('[quote.pdf](_attachments/01JE5K0000000000000000ABCD/quote.pdf)');
    expect(parsed.body).toContain('![site photo.png](_attachments/01JE5K0000000000000000ABCD/site%20photo.png)');
    expect(parsed.body).toContain('Speak soon');
    expect(parsed.body).not.toContain('quoted old text');
  });

  it.each([true, false])('files labelled threads into Inbox (Inbox exists: %s), saves attachments, and swaps the label', (inboxExists) => {
    const files: Array<{ folder: string; name: string; content?: string }> = [];
    const folderObj = (path: string): any => ({
      getFoldersByName: (n: string) => { const hit = created.has(`${path}/${n}`) || n === '0 - Ai Brain' || n === 'JNote' || (inboxExists && n === 'Inbox'); let used = !hit; return { hasNext: () => !used, next: () => { used = true; return folderObj(`${path}/${n}`); } }; },
      createFolder: (n: string) => { created.add(`${path}/${n}`); return folderObj(`${path}/${n}`); },
      getFilesByName: (n: string) => { const hit = files.some((f) => f.folder === path && f.name === n); let used = !hit; return { hasNext: () => !used }; },
      createFile: (a: any, content?: string) => { files.push(typeof a === 'string' ? { folder: path, name: a, content } : { folder: path, name: a.name }); return {}; },
    });
    const created = new Set<string>();
    const removed: string[] = [], added: string[] = [];
    const label = { n: 'JNote', getThreads: () => [thread] };
    const done = { n: 'JNote/done' };
    const att = { getSize: () => 10, getName: () => 'plan.pdf', getContentType: () => 'application/pdf', copyBlob: () => ({ setName: (n: string) => ({ name: n }) }) };
    const msg = { getFrom: () => 'a@b.c', getTo: () => 'me', getDate: () => new Date('2026-12-01T00:00:00Z'), getPlainBody: () => 'hello', getAttachments: () => [att] };
    const thread = { getFirstMessageSubject: () => 'Plan', getMessages: () => [msg], removeLabel: () => removed.push('JNote'), addLabel: () => added.push('JNote/done') };
    const l = load({
      GmailApp: { getUserLabelByName: (n: string) => (n === 'JNote' ? label : done), createLabel: () => done },
      DriveApp: { getRootFolder: () => folderObj('') },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    });
    l.captureLabelledEmail();
    const page = files.find((f) => f.name === 'Plan.md')!;
    expect(page.folder).toMatch(/Inbox$/);
    expect(page.content).toContain('title: "Plan"');
    const pid = /^id: (\S+)$/m.exec(page.content!)![1];
    expect(page.content).toContain(`](_attachments/${pid}/plan.pdf)`);
    expect(files.find((f) => f.name === 'plan.pdf')!.folder).toMatch(new RegExp(`_attachments/${pid}$`));
    expect(created.has('/0 - Ai Brain/JNote/Inbox')).toBe(!inboxExists);
    expect(removed).toEqual(['JNote']);
    expect(added).toEqual(['JNote/done']);
  });
});
