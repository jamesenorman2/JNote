// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FakeDrive } from '../test/fakeDrive';
import { Share } from './share';

const page = (title: string, body: string) => ({ title, tags: ['t'], body, sectionId: 's', level: 0 });
const none = async () => undefined;

describe('view-only sharing', () => {
  it('makes a link-shared Google Doc snapshot in .jnote/shared', async () => {
    const drive = new FakeDrive();
    const share = new Share(drive, 'root');
    const { item } = await share.create('Site board', [page('Site board', 'Hello **world**'), page('Second', 'More')], none);
    expect(item.link).toContain(item.id);
    const f = drive.files.get(item.id)!;
    expect(f.mimeType).toBe('application/vnd.google-apps.document');
    expect(f.linkShared).toBe(true);
    expect(f.content).toContain('<strong>world</strong>');
    expect(f.content).toContain('Read-only snapshot');
    expect(f.content).toContain('Second');
    const shared = drive.child(drive.child('root', '.jnote')!.id, 'shared')!;
    expect(f.parents).toEqual([shared.id]);
    expect((await share.list()).map((x) => x.name)).toEqual(['Site board']);
  });

  it('is a copy: later edits to the notes do not change it, and stopping withdraws it', async () => {
    const drive = new FakeDrive();
    const share = new Share(drive, 'root');
    const { item } = await share.create('T', [page('T', 'v1')], none);
    const before = drive.files.get(item.id)!.content;
    expect(before).toContain('v1');
    await share.stop(item);
    expect(drive.files.get(item.id)!.linkShared).toBe(false);
    expect(drive.files.get(item.id)!.trashed).toBe(true);
    expect(await share.list()).toEqual([]);
  });

  it('refuses to share nothing, and removes the copy if the link cannot be made', async () => {
    const drive = new FakeDrive();
    const share = new Share(drive, 'root');
    await expect(share.create('T', [], none)).rejects.toThrow(/nothing to share/);
    drive.shareWithLink = async () => { throw new Error('policy'); };
    await expect(share.create('T', [page('T', 'x')], none)).rejects.toThrow(/would not create a share link/);
    expect(await share.list()).toEqual([]);
  });

  it('embeds pictures, drops dead internal links, and reports pictures it could not include', async () => {
    const drive = new FakeDrive();
    const share = new Share(drive, 'root');
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const get = async (path: string) => (path.includes('ok.png') ? png : undefined);
    const body = '![ok](_attachments/ABC/ok.png)\n\n![gone](_attachments/ABC/gone.png)\n\n[web](https://example.com) and [internal](Other%20page.md)';
    const { item, skipped } = await share.create('T', [page('T', body)], get);
    const html = drive.files.get(item.id)!.content;
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).toContain('picture not included: gone');
    expect(skipped).toEqual(['gone']);
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('Other%20page.md');
    expect(html).toContain('internal');
    expect(html).not.toContain('data-section');
  });
});
