import MiniSearch from 'minisearch';
import { indexNodes, pathTo } from '../model/tree';
import type { BodyRec, ExtractedRec, NodeRec } from '../store/db';

export interface SearchDoc {
  /** Page node id. */
  id: string;
  /** The page's permanent id (names its attachment folder). */
  pageId?: string;
  /** Text read from files attached to the page. */
  attachments: Array<{ name: string; text: string }>;
  title: string;
  body: string;
  tags: string[];
  /** "Notebook / Group / Section" */
  where: string;
  notebookId: string;
  sectionId: string;
  /** Every folder the page sits in, outermost first (parallel to the parts of `where`). */
  folderIds: string[];
  modified?: string;
}

export interface SearchFilter {
  /** Only pages somewhere inside this folder (at any depth). */
  folderId?: string;
  notebookId?: string;
  sectionId?: string;
  tag?: string;
}

export interface Hit {
  doc: SearchDoc;
  snippet: string;
  score: number;
  /** The indexed words that matched (for highlighting). */
  terms: string[];
}

/** Text worth indexing: link targets and image paths are noise. */
export function plainText(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, ' ') // canvas block separators and other comments
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*]\s\[[ x]\]|[-*+]|\d+\.|>|#{1,6})\s+/gm, '')
    .replace(/[*_`~|\\]/g, ' ')
    .replace(/<br>/g, ' ');
}

export function normalizeTag(t: string): string {
  return t.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
}

/** The searchable record for one page, or undefined if it is not under a top-level folder (e.g. the app's own folder). */
export function docForPage(ix: ReturnType<typeof indexNodes>, n: NodeRec, plainBody: string, attachments: SearchDoc['attachments']): SearchDoc | undefined {
  if (n.kind !== 'page' || n.dirty === 'trash') return undefined;
  const path = pathTo(ix, n.id);
  if (path.length < 2 || path[0].kind !== 'folder' || path[0].name === '.jnote') return undefined; // not under a top-level folder
  const folders = path.slice(0, -1);
  return {
    id: n.id,
    pageId: n.meta?.id,
    attachments,
    title: n.meta?.title ?? n.name,
    body: plainBody,
    tags: (n.meta?.tags ?? []).map(normalizeTag),
    where: folders.map((f) => f.name).join(' / '),
    notebookId: folders[0].id,
    sectionId: n.parentId,
    folderIds: folders.map((f) => f.id),
    modified: n.meta?.modified,
  };
}

/** One document per page that is in the tree (not deleted). */
export function buildDocs(nodes: NodeRec[], bodies: Map<string, BodyRec>, rootId: string, extracted: ExtractedRec[] = []): SearchDoc[] {
  const byPage = new Map<string, Array<{ name: string; text: string }>>();
  for (const e of extracted) if (e.text) byPage.set(e.pageId, [...(byPage.get(e.pageId) ?? []), { name: e.name, text: e.text }]);
  const ix = indexNodes(nodes, rootId);
  const docs: SearchDoc[] = [];
  for (const n of nodes) {
    const d = docForPage(ix, n, plainText(bodies.get(n.id)?.body ?? ''), (n.meta?.id && byPage.get(n.meta.id)) || []);
    if (d) docs.push(d);
  }
  return docs;
}

const FIELDS = ['title', 'body', 'tagText', 'where', 'attachmentText'];
const MS_OPTIONS = {
  fields: FIELDS,
  storeFields: [] as string[],
  searchOptions: { boost: { title: 3, tagText: 2, where: 0.5, attachmentText: 0.6 }, prefix: true, fuzzy: 0.15, combineWith: 'AND' as const },
};
type IndexedDoc = SearchDoc & { tagText: string; attachmentText: string };
const toIndexed = (d: SearchDoc): IndexedDoc => ({ ...d, tagText: d.tags.join(' '), attachmentText: d.attachments.map((a) => a.text).join(' ') });

export class SearchIndex {
  private ms = new MiniSearch<IndexedDoc>(MS_OPTIONS);
  private byId = new Map<string, SearchDoc>();

  constructor(docs: SearchDoc[] = []) {
    this.ms.addAll(docs.map(toIndexed));
    for (const d of docs) this.byId.set(d.id, d);
  }

  /** Add a page, or replace it if it is already indexed. */
  upsert(doc: SearchDoc): void {
    if (this.ms.has(doc.id)) this.ms.replace(toIndexed(doc));
    else this.ms.add(toIndexed(doc));
    this.byId.set(doc.id, doc);
  }

  remove(id: string): void {
    if (this.ms.has(id)) this.ms.discard(id);
    this.byId.delete(id);
  }

  /** True when the page's details are held (they are re-attached after a restore). */
  has(id: string): boolean {
    return this.byId.has(id);
  }

  get size(): number {
    return this.byId.size;
  }

  /** The searchable terms as a string, to save and reload later instead of reading every page again. */
  serialise(): string {
    return JSON.stringify(this.ms.toJSON());
  }

  /** Restore an index saved by serialise(). Pages are then re-attached one by one with adopt() as they are confirmed unchanged. */
  static restore(json: string): SearchIndex {
    const ix = new SearchIndex();
    ix.ms = MiniSearch.loadJSON<IndexedDoc>(json, MS_OPTIONS);
    return ix;
  }

  /** Keep a page's details for results when its terms are already in a restored index. */
  adopt(doc: SearchDoc): void {
    this.byId.set(doc.id, doc);
  }

  get docs(): SearchDoc[] {
    return [...this.byId.values()];
  }

  search(query: string, filter: SearchFilter = {}, limit = 100): Hit[] {
    const ok = (d: SearchDoc) =>
      (!filter.folderId || d.folderIds.includes(filter.folderId)) &&
      (!filter.notebookId || d.notebookId === filter.notebookId) &&
      (!filter.sectionId || d.sectionId === filter.sectionId) &&
      (!filter.tag || d.tags.includes(filter.tag));
    const q = query.trim();
    if (!q) {
      return this.docs
        .filter(ok)
        .sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? ''))
        .slice(0, limit)
        .map((doc) => ({ doc, snippet: doc.body.trim().slice(0, 140), score: 0, terms: [] }));
    }
    const keep = (r: { id: unknown }) => { const d = this.byId.get(r.id as string); return !!d && ok(d); };
    // Every word must match; if that finds nothing (a typo, or a word the page does not have), pages matching most words.
    let res = this.ms.search(q, { filter: keep });
    if (!res.length && /\s/.test(q)) res = this.ms.search(q, { filter: keep, combineWith: 'OR' });
    return res.slice(0, limit).map((r) => {
      const doc = this.byId.get(r.id as string)!;
      const terms = Object.keys(r.match);
      const inBody = terms.some((t) => doc.body.toLowerCase().includes(t.toLowerCase()));
      const att = !inBody && doc.attachments.find((a) => terms.some((t) => a.text.toLowerCase().includes(t.toLowerCase())));
      return { doc, score: r.score, terms, snippet: att ? `Attachment ${att.name}: ${snippetFor(att.text, terms)}` : snippetFor(doc.body, terms) };
    });
  }
}

export function snippetFor(body: string, terms: string[]): string {
  const text = body.replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.slice(0, 140);
  const start = Math.max(0, at - 40);
  return (start > 0 ? '…' : '') + text.slice(start, start + 160) + (start + 160 < text.length ? '…' : '');
}

/** Tag name → pages carrying it. */
export function tagSummary(docs: SearchDoc[]): Array<{ tag: string; docs: SearchDoc[] }> {
  const m = new Map<string, SearchDoc[]>();
  for (const d of docs) for (const t of d.tags) m.set(t, [...(m.get(t) ?? []), d]);
  return [...m.entries()].map(([tag, ds]) => ({ tag, docs: ds })).sort((a, b) => b.docs.length - a.docs.length || a.tag.localeCompare(b.tag));
}

/** Unchecked to-do items with the page they are on (raw Markdown bodies, not the plain text). */
export function openTodos(nodes: NodeRec[], bodies: Map<string, BodyRec>, rootId: string): Array<{ id: string; title: string; where: string; text: string }> {
  const docs = buildDocs(nodes, new Map(), rootId);
  const out: Array<{ id: string; title: string; where: string; text: string }> = [];
  for (const d of docs) {
    const body = bodies.get(d.id)?.body ?? '';
    for (const m of body.matchAll(/^\s*[-*]\s\[ \]\s+(.+)$/gm)) out.push({ id: d.id, title: d.title, where: d.where, text: m[1] });
  }
  return out;
}
