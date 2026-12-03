import type { DriveApi } from '../../drive/client';
import { isLocalId } from '../../lib/id';
import { fileNameFromTitle, isPageFile } from '../../model/page';
import { plainText } from '../../search/search';
import type { JNoteDB, NodeRec } from '../../store/db';
import { countNotebook, parseHierarchy, type GroupNode, type SectionNode } from './hierarchy';
import { htmlToMarkdown } from './inline';
import type { DumpSource } from './apply';

const WORD = /[\p{L}\p{N}]{2,}/gu;
const words = (s: string): string[] => (s.toLowerCase().match(WORD) ?? []);

function inTitle(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) if (e.localName === 'Title') return true;
  return false;
}

/** Every text run of a OneNote page, as plain text lines. */
export function originalLines(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out: string[] = [];
  for (const t of Array.from(doc.getElementsByTagNameNS('*', 'T'))) {
    if (inTitle(t)) continue; // the title is kept in the page header, not the body
    const plain = htmlToMarkdown(t.textContent ?? '', { dropped: new Set() }).plain.trim();
    if (plain) out.push(plain);
  }
  return out;
}

export function countAttachments(xml: string): number {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return ['Image', 'InsertedFile', 'MediaFile'].reduce((n, tag) => n + doc.getElementsByTagNameNS('*', tag).length, 0);
}

/** How many of the original page's words appear in the converted text (counting repeats). 1 = nothing lost. */
export function wordCoverage(xml: string, body: string): { total: number; matched: number } {
  const have = new Map<string, number>();
  for (const w of words(plainText(body))) have.set(w, (have.get(w) ?? 0) + 1);
  let total = 0, matched = 0;
  for (const w of words(originalLines(xml).join(' '))) {
    total++;
    const n = have.get(w) ?? 0;
    if (n > 0) {
      matched++;
      have.set(w, n - 1);
    }
  }
  return { total, matched };
}

export interface PageCheck {
  path: string;
  title: string;
  onenoteId: string;
  nodeId?: string;
  problems: string[];
  /** Words kept, 0..1 (undefined when the page has no text). */
  coverage?: number;
}

export interface VerifyReport {
  at: string;
  expected: { notebooks: number; sections: number; pages: number };
  imported: number;
  notExported: number;
  missing: PageCheck[];
  /** Pages and attachment files still waiting to be uploaded to Drive. */
  unsynced: { pages: number; files: number };
  driveMismatches: string[];
  driveChecked: boolean;
  /** Every page that was checked (for spot-checking). */
  checks: PageCheck[];
  flagged: PageCheck[];
  ready: boolean;
  reasons: string[];
}

const COVERAGE_MIN = 0.98;

export async function verifyImport(
  db: JNoteDB,
  src: DumpSource,
  opts: { rootId: string; only?: string[]; drive?: DriveApi; onProgress?: (done: number, total: number) => void },
): Promise<VerifyReport> {
  const h = parseHierarchy(await src.hierarchyXml());
  const notebooks = h.notebooks.filter((n) => !opts.only || opts.only.includes(n.name));
  const nodes = await db.nodes.toArray();
  const byOid = new Map<string, NodeRec>();
  for (const n of nodes) if (n.kind === 'page' && typeof n.meta?.onenote_id === 'string' && n.dirty !== 'trash') byOid.set(n.meta.onenote_id as string, n);
  const blobs = await db.blobs.toArray();
  const blobsByPage = new Map<string, number>();
  for (const b of blobs) blobsByPage.set(b.pageId, (blobsByPage.get(b.pageId) ?? 0) + 1);

  const folderIn = (parentId: string, name: string) =>
    nodes.find((n) => n.kind === 'folder' && n.parentId === parentId && n.dirty !== 'trash' && n.name.toLowerCase() === fileNameFromTitle(name).toLowerCase());

  const expected = { notebooks: notebooks.length, sections: 0, pages: 0 };
  for (const nb of notebooks) {
    const c = countNotebook(nb);
    expected.sections += c.sections;
    expected.pages += c.pages;
  }

  const report: VerifyReport = {
    at: new Date().toISOString(), expected, imported: 0, notExported: 0, missing: [], unsynced: { pages: 0, files: 0 },
    driveMismatches: [], driveChecked: false, checks: [], flagged: [], ready: false, reasons: [],
  };
  const sectionFolders: Array<{ node: NodeRec; path: string; expectedPages: number }> = [];
  let done = 0;

  async function checkSection(parent: NodeRec | undefined, sec: SectionNode, path: string) {
    const folder = parent && folderIn(parent.id, sec.name);
    const where = `${path}/${sec.name}`;
    const order = folder?.sidecar?.pages ?? [];
    let importedHere = 0;
    for (const ref of sec.pages) {
      opts.onProgress?.(done++, expected.pages);
      const chk: PageCheck = { path: where, title: ref.name, onenoteId: ref.id, problems: [] };
      report.checks.push(chk);
      const xml = await src.pageXml(ref.id);
      const node = byOid.get(ref.id);
      if (!xml) {
        report.notExported++;
        chk.problems.push('Not in the export (nothing to compare).');
        if (node) importedHere++;
        report.flagged.push(chk);
        continue;
      }
      if (!node) {
        chk.problems.push('Not imported.');
        report.missing.push(chk);
        report.flagged.push(chk);
        continue;
      }
      report.imported++;
      importedHere++;
      chk.nodeId = node.id;
      chk.title = node.meta?.title ?? ref.name;
      if (!folder || node.parentId !== folder.id) chk.problems.push('Page is not in the expected section.');
      const body = (await db.bodies.get(node.id))?.body ?? '';
      const cov = wordCoverage(xml, body);
      if (cov.total) {
        chk.coverage = cov.matched / cov.total;
        if (chk.coverage < COVERAGE_MIN) chk.problems.push(`Only ${Math.round(chk.coverage * 100)}% of the original words are in the page (${cov.total - cov.matched} missing).`);
      }
      const wantFiles = countAttachments(xml);
      const haveFiles = node.meta?.id ? blobsByPage.get(node.meta.id as string) ?? 0 : 0;
      if (haveFiles < wantFiles) chk.problems.push(`${wantFiles - haveFiles} picture(s)/file(s) fewer than in OneNote (they may be missing from the export).`);
      const pos = order.findIndex((o) => o.id === node.meta?.id);
      if (pos < 0) chk.problems.push('Page is missing from the section order.');
      else if (order[pos].level !== Math.min(ref.level, 2)) chk.problems.push('Sub-page level differs from OneNote.');
      if (node.dirty || isLocalId(node.id)) report.unsynced.pages++;
      if (chk.problems.length) report.flagged.push(chk);
    }
    if (folder) sectionFolders.push({ node: folder, path: where, expectedPages: importedHere });
    else if (sec.pages.length) report.driveMismatches.push(`${where}: section folder not found.`);
  }

  async function walk(parent: NodeRec | undefined, list: Array<GroupNode | SectionNode>, path: string) {
    for (const c of list) {
      if (c.kind === 'group') await walk(parent && folderIn(parent.id, c.name), c.children, `${path}/${c.name}`);
      else await checkSection(parent, c, path);
    }
  }
  for (const nb of notebooks) await walk(folderIn(opts.rootId, nb.name), nb.children, nb.name);

  report.unsynced.files = blobs.filter((b) => b.dirty).length;

  // Ask Drive itself how many page files each section holds.
  if (opts.drive && sectionFolders.every((s) => !isLocalId(s.node.id))) {
    try {
      for (const s of sectionFolders) {
        const count = (await opts.drive.listChildren(s.node.id)).filter((f) => isPageFile(f.name)).length;
        const local = nodes.filter((n) => n.kind === 'page' && n.parentId === s.node.id && n.dirty !== 'trash').length;
        if (count < s.expectedPages) report.driveMismatches.push(`${s.path}: ${s.expectedPages} page(s) imported but Drive has ${count}.`);
        else if (count !== local) report.driveMismatches.push(`${s.path}: Drive has ${count} page file(s), this device has ${local}.`);
      }
      report.driveChecked = true;
    } catch {
      report.driveMismatches.push('Could not read Drive to compare (offline?).');
    }
  }

  const r = report.reasons;
  if (report.missing.length) r.push(`${report.missing.length} page(s) were not imported.`);
  if (report.notExported) r.push(`${report.notExported} page(s) are missing from the export. Re-run the export script for them.`);
  if (report.unsynced.pages || report.unsynced.files) r.push(`${report.unsynced.pages} page(s) and ${report.unsynced.files} file(s) are not in Drive yet. Wait for sync to finish.`);
  if (report.driveMismatches.length) r.push(`${report.driveMismatches.length} section(s) differ between this device and Drive.`);
  if (!report.driveChecked) r.push('Drive was not compared (needs a connection).');
  const content = report.flagged.filter((c) => c.problems.length && c.nodeId);
  if (content.length) r.push(`${content.length} page(s) have content differences to look at.`);
  report.ready = r.length === 0;
  opts.onProgress?.(expected.pages, expected.pages);
  return report;
}

/** Pages to look at by eye: every flagged page, plus a random sample of the rest. */
export function pickSpotCheck(report: VerifyReport, sample = 30, rand: () => number = Math.random): PageCheck[] {
  const rest = report.checks.filter((c) => c.nodeId && !c.problems.length);
  const picked = [...rest].sort(() => rand() - 0.5).slice(0, sample);
  return [...report.flagged.filter((c) => c.nodeId), ...picked];
}

export function verifyMarkdown(r: VerifyReport, marks: Record<string, 'ok' | 'problem'> = {}): string {
  const lines = [
    '# OneNote migration check',
    '',
    `Checked ${r.at}.`,
    '',
    `**${r.ready ? 'READY to cut over' : 'NOT ready yet'}**`,
    ...r.reasons.map((x) => `- ${x}`),
    '',
    '| | OneNote export | JNote |',
    '|---|---|---|',
    `| Pages | ${r.expected.pages} | ${r.imported} imported, ${r.missing.length} missing, ${r.notExported} not exported |`,
    `| Not yet in Drive | | ${r.unsynced.pages} pages, ${r.unsynced.files} files |`,
    '',
  ];
  if (r.driveMismatches.length) lines.push('## Drive differences', '', ...r.driveMismatches.map((x) => `- ${x}`), '');
  const flagged = r.flagged;
  if (flagged.length) lines.push('## Pages to look at', '', ...flagged.map((c) => `- ${c.path} › ${c.title}\n${c.problems.map((p) => `  - ${p}`).join('\n')}`), '');
  const m = Object.entries(marks);
  if (m.length) {
    const byId = new Map(r.checks.map((c) => [c.onenoteId, c]));
    lines.push('## Spot-check', '', ...m.map(([id, v]) => `- [${v === 'ok' ? 'x' : ' '}] ${byId.get(id)?.path ?? ''} › ${byId.get(id)?.title ?? id}${v === 'problem' ? ' — PROBLEM' : ''}`), '');
  }
  return lines.join('\n');
}
