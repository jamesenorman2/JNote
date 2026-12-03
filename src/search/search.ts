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
  modified?: string;
}

export interface SearchFilter {
  notebookId?: string;
  sectionId?: string;
  tag?: string;
}

export interface Hit {
  doc: SearchDoc;
  snippet: string;
  score: number;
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

/** One document per page that is in the tree (not deleted). */
export function buildDocs(nodes: NodeRec[], bodies: Map<string, BodyRec>, rootId: string, extracted: ExtractedRec[] = []): SearchDoc[] {
  const byPage = new Map<string, Array<{ name: string; text: string }>>();
  for (const e of extracted) if (e.text) byPage.set(e.pageId, [...(byPage.get(e.pageId) ?? []), { name: e.name, text: e.text }]);
  const ix = indexNodes(nodes, rootId);
  const docs: SearchDoc[] = [];
  for (const n of nodes) {
    if (n.kind !== 'page' || n.dirty === 'trash') continue;
    const path = pathTo(ix, n.id);
    if (path.length < 2 || path[0].kind !== 'folder' || path[0].name === '.jnote') continue; // not under a notebook
    const folders = path.slice(0, -1);
    docs.push({
      id: n.id,
      pageId: n.meta?.id,
      attachments: (n.meta?.id && byPage.get(n.meta.id)) || [],
      title: n.meta?.title ?? n.name,
      body: plainText(bodies.get(n.id)?.body ?? ''),
      tags: (n.meta?.tags ?? []).map(normalizeTag),
      where: folders.map((f) => f.name).join(' / '),
      notebookId: folders[0].id,
      sectionId: n.parentId,
      modified: n.meta?.modified,
    });
  }
  return docs;
}

export class SearchIndex {
  private ms = new MiniSearch<SearchDoc & { tagText: string; attachmentText: string }>({
    fields: ['title', 'body', 'tagText', 'where', 'attachmentText'],
    storeFields: [],
    searchOptions: { boost: { title: 3, tagText: 2, where: 0.5, attachmentText: 0.6 }, prefix: true, fuzzy: 0.15, combineWith: 'AND' },
  });
  private byId = new Map<string, SearchDoc>();

  constructor(docs: SearchDoc[]) {
    this.ms.addAll(docs.map((d) => ({ ...d, tagText: d.tags.join(' '), attachmentText: d.attachments.map((a) => a.text).join(' ') })));
    for (const d of docs) this.byId.set(d.id, d);
  }

  get docs(): SearchDoc[] {
    return [...this.byId.values()];
  }

  search(query: string, filter: SearchFilter = {}, limit = 100): Hit[] {
    const ok = (d: SearchDoc) =>
      (!filter.notebookId || d.notebookId === filter.notebookId) &&
      (!filter.sectionId || d.sectionId === filter.sectionId) &&
      (!filter.tag || d.tags.includes(filter.tag));
    const q = query.trim();
    if (!q) {
      return this.docs
        .filter(ok)
        .sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? ''))
        .slice(0, limit)
        .map((doc) => ({ doc, snippet: doc.body.trim().slice(0, 140), score: 0 }));
    }
    const res = this.ms.search(q, { filter: (r) => ok(this.byId.get(r.id as string)!) });
    return res.slice(0, limit).map((r) => {
      const doc = this.byId.get(r.id as string)!;
      const terms = Object.keys(r.match);
      const inBody = terms.some((t) => doc.body.toLowerCase().includes(t.toLowerCase()));
      const att = !inBody && doc.attachments.find((a) => terms.some((t) => a.text.toLowerCase().includes(t.toLowerCase())));
      return { doc, score: r.score, snippet: att ? `Attachment ${att.name}: ${snippetFor(att.text, terms)}` : snippetFor(doc.body, terms) };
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
