import { forgetStray, reattach, sortPages } from '../../store/strays';
import { localId, ulid } from '../../lib/id';
import { fileNameFromTitle, uniqueName } from '../../model/page';
import type { PageOrderEntry } from '../../model/sidecar';
import type { JNoteDB, NodeRec } from '../../store/db';
import { mimeFor, safeFileName } from '../../model/attachments';
import { boxesToHeader, joinBlocks, normalise } from '../../model/canvas';
import { convertPage, type ConvertedPage } from './page';
import { countNotebook, parseHierarchy, type GroupNode, type Hierarchy, type PageRef, type SectionNode } from './hierarchy';

/** Where the exporter's output is read from. See docs/IMPORT-ONENOTE.md for the folder layout. */
export interface DumpSource {
  hierarchyXml(): Promise<string>;
  pageXml(pageId: string): Promise<string | undefined>;
  binary(pageId: string, callbackId: string): Promise<Blob | undefined>;
}

/** Same rule as the exporter script: file names made from OneNote ids. */
export const fileKey = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, '_');

/** Read a dump from the files of a folder the user picked (paths are relative to the folder). */
export function dumpFromFiles(files: Iterable<File>): DumpSource {
  const map = new Map<string, File>();
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    map.set(rel.split('/').slice(1).join('/') || rel, f); // drop the picked folder's own name
  }
  const text = async (p: string) => map.get(p)?.text();
  return {
    async hierarchyXml() {
      const t = await text('hierarchy.xml');
      if (!t) throw new Error('hierarchy.xml not found. Pick the folder the export script created.');
      return t;
    },
    pageXml: (id) => text(`pages/${fileKey(id)}.xml`),
    async binary(pageId, callbackId) {
      const f = map.get(`binaries/${fileKey(pageId)}/${fileKey(callbackId)}`);
      return f ? new Blob([f], { type: mimeFor(f.name) === 'application/octet-stream' ? '' : mimeFor(f.name) }) : undefined;
    },
  };
}

export type PageStatus = 'ok' | 'warnings' | 'failed' | 'not-exported' | 'already-imported';

export interface PageReport {
  path: string;
  title: string;
  status: PageStatus;
  warnings: string[];
  counts?: ConvertedPage['counts'];
  error?: string;
}

export interface ImportReport {
  startedAt: string;
  finishedAt?: string;
  notebooks: string[];
  expectedPages: number;
  skipped: Hierarchy['skipped'];
  pages: PageReport[];
}

export interface ImportProgress {
  done: number;
  total: number;
  current: string;
}

export interface ImportOptions {
  rootId: string;
  /** Only import notebooks with these names (default: all). */
  only?: string[];
  onProgress?: (p: ImportProgress) => void;
  signal?: AbortSignal;
  /** Called after local writes so syncing can start. */
  onChange?: () => void;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Count what an export contains, without importing (for the "ready to import" screen). */
export async function previewDump(src: DumpSource) {
  const h = parseHierarchy(await src.hierarchyXml());
  return { hierarchy: h, notebooks: h.notebooks.map((n) => ({ name: n.name, ...countNotebook(n) })) };
}

async function findOrCreateFolder(db: JNoteDB, parentId: string, name: string, role: 'notebook' | 'group' | 'section', color?: string) {
  parentId = await db.currentId(parentId); // the sync engine may have swapped a temporary id for a Drive id mid-import
  const sibs = (await db.nodes.where('parentId').equals(parentId).toArray()).filter((n) => n.dirty !== 'trash');
  const wanted = fileNameFromTitle(name);
  const hit = sibs.find((n) => n.kind === 'folder' && n.name.toLowerCase() === wanted.toLowerCase());
  if (hit) return hit;
  const node: NodeRec = {
    id: localId(), kind: 'folder', parentId, name: uniqueName(wanted, sibs.map((s) => s.name)), role,
    sidecar: color ? { color } : {}, sidecarDirty: true, dirty: 'create',
  };
  await db.nodes.put(node);
  return node;
}

/** Import every notebook found in the dump into the local database. The sync engine uploads it afterwards. Safe to re-run. */
export async function runImport(
  db: JNoteDB,
  attachmentsStore: { addForPageId(pageId: string, data: Blob, name: string, taken: Set<string>): Promise<string> },
  src: DumpSource,
  opts: ImportOptions,
): Promise<ImportReport> {
  const h = parseHierarchy(await src.hierarchyXml());
  const notebooks = h.notebooks.filter((n) => !opts.only || opts.only.includes(n.name));
  const report: ImportReport = {
    startedAt: new Date().toISOString(),
    notebooks: notebooks.map((n) => n.name),
    expectedPages: notebooks.reduce((s, n) => s + countNotebook(n).pages, 0),
    skipped: h.skipped,
    pages: [],
  };

  // Pages brought in by an earlier run are recognised by their OneNote id and left alone, but only if they can actually be
  // seen in the library: ones cut off from it (an import that broke off, or was then deleted) are brought in again.
  await reattach(db);
  const { inLibrary, strays } = await sortPages(db, opts.rootId);
  const already = new Set(inLibrary.map((n) => n.meta?.onenote_id).filter((x): x is string => typeof x === 'string'));
  const cutOff = new Map(strays.filter((n) => typeof n.meta?.onenote_id === 'string').map((n) => [n.meta!.onenote_id as string, n]));

  let done = 0;
  const bump = (current: string) => opts.onProgress?.({ done, total: report.expectedPages, current });

  async function importSection(parent: NodeRec, sec: SectionNode, path: string) {
    const folder = await findOrCreateFolder(db, parent.id, sec.name, 'section', sec.color);
    const order: PageOrderEntry[] = [];
    const taken = (await db.nodes.where('parentId').equals(await db.currentId(folder.id)).toArray()).map((n) => n.name);
    for (const ref of sec.pages) {
      if (opts.signal?.aborted) return folder;
      const where = `${path}/${sec.name}`;
      bump(`${where} › ${ref.name}`);
      const pr = await importPage(folder, ref, where, taken, order);
      report.pages.push(pr);
      done++;
      if (done % 5 === 0) await tick(); // keep the screen responsive
    }
    if (order.length) {
      const cur = (await db.nodes.get(await db.currentId(folder.id)))!;
      await db.nodes.put({ ...cur, sidecar: { ...cur.sidecar, pages: [...(cur.sidecar?.pages ?? []), ...order] }, sidecarDirty: true });
    }
    opts.onChange?.();
    return folder;
  }

  async function importPage(folder: NodeRec, ref: PageRef, path: string, taken: string[], order: PageOrderEntry[]): Promise<PageReport> {
    const base = { path, title: ref.name };
    if (already.has(ref.id)) return { ...base, status: 'already-imported', warnings: [] };
    try {
      const xml = await src.pageXml(ref.id);
      if (!xml) return { ...base, status: 'not-exported', warnings: ['The export has no file for this page.'] };
      const pageId = ulid();
      const conv = await convertPage(xml, {
        pageId,
        fallbackTitle: ref.name,
        resolver: async (b) => {
          if (b.inlineBase64) {
            try {
              const bin = atob(b.inlineBase64);
              const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
              return new Blob([bytes]);
            } catch {
              /* fall through to the exported file */
            }
          }
          return b.callbackId ? src.binary(ref.id, b.callbackId) : undefined;
        },
      });
      const names = new Set<string>();
      for (const a of conv.attachments) {
        // converter already chose unique names; store them as given
        await attachmentsStore.addForPageId(pageId, a.blob, safeFileName(a.name, 'file'), names);
      }
      const name = uniqueName(fileNameFromTitle(conv.title), taken);
      taken.push(name);
      const meta: NodeRec['meta'] = {
        id: pageId,
        title: conv.title,
        created: conv.created ?? ref.created,
        modified: conv.modified ?? ref.modified,
        tags: conv.tags,
        layout: conv.canvas ? 'canvas' : 'flow',
        onenote_id: ref.id,
        ...(conv.canvas ? { canvas: boxesToHeader(normalise(conv.canvas.map((c) => ({ x: c.x, y: c.y, w: c.width && c.width >= 120 ? c.width : 360, h: c.height ?? 0 })))) } : {}),
      };
      const body = conv.canvas ? joinBlocks(conv.canvas.map((c) => c.markdown)) : conv.body;
      const node: NodeRec = { id: localId(), kind: 'page', parentId: await db.currentId(folder.id), name, loaded: true, dirty: 'create', meta };
      await db.transaction('rw', db.nodes, db.bodies, async () => {
        await db.nodes.put(node);
        await db.bodies.put({ id: node.id, body, rev: 1 });
      });
      const old = cutOff.get(ref.id);
      if (old) await forgetStray(db, old); // the fresh copy takes its place
      order.push({ id: pageId, level: Math.min(ref.level, 2) });
      return { ...base, title: conv.title, status: conv.warnings.length ? 'warnings' : 'ok', warnings: conv.warnings, counts: conv.counts };
    } catch (e) {
      return { ...base, status: 'failed', warnings: [], error: (e as Error).message };
    }
  }

  async function importChildren(parent: NodeRec, children: Array<GroupNode | SectionNode>, path: string) {
    const names: string[] = [];
    for (const c of children) {
      if (opts.signal?.aborted) break;
      if (c.kind === 'group') {
        const g = await findOrCreateFolder(db, parent.id, c.name, 'group', c.color);
        names.push(g.name);
        await importChildren(g, c.children, `${path}/${c.name}`);
      } else {
        const s = await importSection(parent, c, path);
        names.push(s.name);
      }
    }
    if (names.length) {
      const cur = (await db.nodes.get(await db.currentId(parent.id)))!;
      const have = cur.sidecar?.folders ?? [];
      await db.nodes.put({ ...cur, sidecar: { ...cur.sidecar, folders: [...have, ...names.filter((n) => !have.includes(n))] }, sidecarDirty: true });
    }
  }

  for (const nb of notebooks) {
    if (opts.signal?.aborted) break;
    const root = await findOrCreateFolder(db, opts.rootId, nb.name, 'notebook', nb.color);
    await importChildren(root, nb.children, nb.name);
  }
  report.finishedAt = new Date().toISOString();
  opts.onChange?.();
  return report;
}

/** Plain-text/Markdown reconciliation report. */
export function reportMarkdown(r: ImportReport): string {
  const by = (s: PageStatus) => r.pages.filter((p) => p.status === s);
  const imported = by('ok').length + by('warnings').length;
  const lines = [
    `# OneNote import report`,
    ``,
    `Started ${r.startedAt}${r.finishedAt ? `, finished ${r.finishedAt}` : ' (not finished)'}.`,
    `Notebooks: ${r.notebooks.join(', ') || '(none)'}`,
    ``,
    `| | Pages |`,
    `|---|---|`,
    `| Expected from OneNote | ${r.expectedPages} |`,
    `| Imported | ${imported} (${by('warnings').length} with warnings) |`,
    `| Already imported earlier | ${by('already-imported').length} |`,
    `| Not in the export | ${by('not-exported').length} |`,
    `| Failed | ${by('failed').length} |`,
    `| Not reached | ${Math.max(0, r.expectedPages - r.pages.length)} |`,
    ``,
    `Left out on purpose: ${r.skipped.recycleBinGroups} recycle-bin group(s), ${r.skipped.deletedPagesSections} deleted-pages section(s) (${r.skipped.pagesInSkipped} pages).`,
    ``,
  ];
  const detail = (title: string, list: PageReport[], fmt: (p: PageReport) => string) => {
    if (!list.length) return;
    lines.push(`## ${title}`, '', ...list.map(fmt), '');
  };
  detail('Failed', by('failed'), (p) => `- ${p.path} › ${p.title}: ${p.error}`);
  detail('Not in the export', by('not-exported'), (p) => `- ${p.path} › ${p.title}`);
  detail('Imported with warnings', by('warnings'), (p) => `- ${p.path} › ${p.title}\n${p.warnings.map((w) => `  - ${w}`).join('\n')}`);
  return lines.join('\n');
}
