// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseHierarchy } from './hierarchy';
import { htmlToMarkdown } from './inline';
import { convertPage, type BinaryResolver } from './page';

const NS = 'xmlns:one="http://schemas.microsoft.com/office/onenote/2013/onenote"';
const none: BinaryResolver = async () => undefined;
const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
const stats = () => ({ dropped: new Set<string>() });

describe('inline', () => {
  it('converts bold, italic, links and escapes markdown characters', () => {
    const r = htmlToMarkdown('<span style="font-weight:bold">Hi</span> there <a href="https://x.io">link</a> 2*3', stats());
    expect(r.markdown).toBe('**Hi** there [link](https://x.io) 2\\*3');
    expect(r.plain).toBe('Hi there link 2*3');
  });
  it('keeps whitespace outside emphasis markers', () => {
    expect(htmlToMarkdown('<span style="font-style:italic">a </span>b', stats()).markdown).toBe('*a* b');
  });
  it('records dropped formatting', () => {
    const s = stats();
    htmlToMarkdown('<span style="text-decoration:underline">u</span>', s);
    expect(s.dropped.size).toBe(1);
  });
});

describe('hierarchy', () => {
  it('builds notebooks, groups, sections and page levels, skipping the recycle bin', () => {
    const xml = `<one:Notebooks ${NS}>
      <one:Notebook name="Work" ID="{n1}">
        <one:SectionGroup name="Clients" ID="{g1}">
          <one:Section name="Acme" ID="{s1}">
            <one:Page ID="{p1}" name="Top" pageLevel="1"/>
            <one:Page ID="{p2}" name="Child" pageLevel="2"/>
          </one:Section>
        </one:SectionGroup>
        <one:SectionGroup name="OneNote_RecycleBin" ID="{g2}" isRecycleBin="true"><one:Section name="x" ID="{s9}"/></one:SectionGroup>
      </one:Notebook></one:Notebooks>`;
    const h = parseHierarchy(xml).notebooks;
    expect(h).toHaveLength(1);
    expect(h[0].name).toBe('Work');
    expect(JSON.stringify(h)).toContain('Acme');
    expect(JSON.stringify(h)).not.toContain('OneNote_RecycleBin');
    expect(JSON.stringify(h)).toContain('"level":1');
  });
});

describe('convertPage', () => {
  const page = (inner: string, defs = '') => `<one:Page ${NS} ID="{p}" name="My page" dateTime="2020-01-02T03:04:05.000Z" lastModifiedTime="2021-01-02T03:04:05.000Z">${defs}
    <one:Title><one:OE><one:T><![CDATA[My page]]></one:T></one:OE></one:Title>${inner}</one:Page>`;
  const outline = (oes: string, x = 36, y = 86) =>
    `<one:Outline><one:Position x="${x}" y="${y}"/><one:Size width="300" height="100"/><one:OEChildren>${oes}</one:OEChildren></one:Outline>`;
  const oe = (t: string, extra = '') => `<one:OE ${extra}><one:T><![CDATA[${t}]]></one:T></one:OE>`;

  it('converts title, dates, paragraphs, bullets, nested bullets and headings', async () => {
    const xml = page(
      outline(
        oe('Intro', 'quickStyleIndex="1"') +
          oe('Plain') +
          `<one:OE><one:List><one:Bullet bullet="2"/></one:List><one:T><![CDATA[Item]]></one:T><one:OEChildren><one:OE><one:List><one:Bullet bullet="2"/></one:List><one:T><![CDATA[Sub]]></one:T></one:OE></one:OEChildren></one:OE>`,
      ),
      '<one:QuickStyleDef index="1" name="h1"/>',
    );
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.title).toBe('My page');
    expect(r.created).toBe('2020-01-02T03:04:05.000Z');
    expect(r.layout).toBe('flow');
    expect(r.body).toContain('# Intro');
    expect(r.body).toContain('Plain');
    expect(r.body).toContain('- Item\n    - Sub');
  });

  it('converts to-do tags to task items', async () => {
    const xml = page(
      outline(`<one:OE><one:Tag index="0" completed="true" disabled="false"/><one:T><![CDATA[Done]]></one:T></one:OE><one:OE><one:Tag index="0" completed="false"/><one:T><![CDATA[Open]]></one:T></one:OE>`),
      '<one:TagDef index="0" type="0" symbol="3" name="To Do"/>',
    );
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.body).toContain('- [x] Done');
    expect(r.body).toContain('- [ ] Open');
    expect(r.counts.tasks).toBe(2);
  });

  it('turns other tags into frontmatter tags and an inline marker', async () => {
    const xml = page(outline(`<one:OE><one:Tag index="1"/><one:T><![CDATA[Call Bob]]></one:T></one:OE>`), '<one:TagDef index="1" type="1" symbol="13" name="Important"/>');
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.tags).toEqual(['important']);
    expect(r.body).toContain('Call Bob');
  });

  it('converts tables with the first row as header and cell breaks', async () => {
    const cell = (t: string) => `<one:Cell><one:OEChildren>${oe(t)}</one:OEChildren></one:Cell>`;
    const xml = page(
      outline(`<one:OE><one:Table><one:Columns><one:Column index="0" width="50"/><one:Column index="1" width="50"/></one:Columns>
        <one:Row>${cell('A')}${cell('B|x')}</one:Row><one:Row>${cell('1')}<one:Cell><one:OEChildren>${oe('l1')}${oe('l2')}</one:OEChildren></one:Cell></one:Row></one:Table></one:OE>`),
    );
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.body).toContain('| A | B\\|x |');
    expect(r.body).toContain('| --- | --- |');
    expect(r.body).toContain('| 1 | l1<br>l2 |');
    expect(r.counts.tables).toBe(1);
  });

  it('attaches images and files and links them relatively', async () => {
    const resolver: BinaryResolver = async (ref) => (ref.kind === 'image' ? png : new Blob(['pdf'], { type: 'application/pdf' }));
    const xml = page(
      outline(
        `<one:OE><one:Image format="png" alt="shot"><one:Size width="1" height="1"/><one:Data>AAAA</one:Data></one:Image></one:OE>` +
          `<one:OE><one:InsertedFile pathCache="C:\\x\\Plan.pdf" preferredName="Plan.pdf"/></one:OE>`,
      ),
    );
    const r = await convertPage(xml, { pageId: 'P1', resolver });
    expect(r.attachments.map((a) => a.name).sort()).toEqual(['Plan.pdf', 'image-1.png']);
    expect(r.body).toContain('![shot](_attachments/P1/image-1.png)');
    expect(r.body).toContain('[Plan.pdf](_attachments/P1/Plan.pdf)');
    expect(r.counts).toMatchObject({ images: 1, files: 1 });
  });

  it('warns rather than failing when a binary is missing', async () => {
    const xml = page(outline(`<one:OE><one:Image format="png"><one:Data></one:Data></one:Image></one:OE>`));
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.warnings.join(' ')).toMatch(/missing|not in the export/);
  });

  it('flags side-by-side outlines as canvas and keeps positions', async () => {
    const xml = page(outline(oe('left'), 36, 86) + outline(oe('right'), 500, 86));
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.layout).toBe('canvas');
    expect(r.canvas).toHaveLength(2);
  });

  it('groups consecutive code-style lines into one fence', async () => {
    const xml = page(outline(oe('a=1', 'quickStyleIndex="2"') + oe('b=2', 'quickStyleIndex="2"')), '<one:QuickStyleDef index="2" name="code"/>');
    const r = await convertPage(xml, { pageId: 'P1', resolver: none });
    expect(r.body).toContain('```\na=1\nb=2\n```');
  });
});
