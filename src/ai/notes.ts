import { indexNodes, pathTo, roleOf, RESERVED_ROOT_FOLDERS, type Index } from '../model/tree';
import { buildDocs, SearchIndex, type SearchDoc } from '../search';
import type { BodyRec, ExtractedRec, JNoteDB, NodeRec } from '../store/db';

/** What the AI is told about a page. `id` is the page's permanent id (it survives renames, moves and syncing). */
export interface PageRef {
  id: string;
  title: string;
  where: string;
  tags: string[];
  modified?: string;
}

export interface SectionRef {
  id: string;
  path: string;
}

export interface NotesAccess {
  search(query: string, opts?: { tag?: string; limit?: number }): Array<PageRef & { snippet: string }>;
  read(id: string): { ref: PageRef; body: string; layout: 'flow' | 'canvas'; nodeId: string } | null;
  sections(): SectionRef[];
  /** Resolve a section given as "Notebook / Section" (or a unique ending of it). */
  findSection(path: string): { section?: SectionRef; candidates: SectionRef[] };
}

const handleOf = (d: SearchDoc): string => d.pageId ?? d.id;

/** The AI's view of the notes, built from a snapshot of the local database (so it also works for unsynced pages). */
export class LocalNotes implements NotesAccess {
  private readonly index: SearchIndex;
  private readonly byHandle = new Map<string, SearchDoc>();
  private readonly ix: Index;

  constructor(private readonly nodes: NodeRec[], private readonly bodies: Map<string, BodyRec>, rootId: string, extracted: ExtractedRec[] = []) {
    const docs = buildDocs(nodes, bodies, rootId, extracted);
    this.index = new SearchIndex(docs);
    for (const d of docs) this.byHandle.set(handleOf(d), d);
    this.ix = indexNodes(nodes, rootId);
  }

  private ref(d: SearchDoc): PageRef {
    return { id: handleOf(d), title: d.title, where: d.where, tags: d.tags, modified: d.modified };
  }

  search(query: string, opts: { tag?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
    return this.index.search(query, { tag: opts.tag?.trim().replace(/^#+/, '').toLowerCase() || undefined }, limit).map((h) => ({ ...this.ref(h.doc), snippet: h.snippet }));
  }

  read(id: string) {
    const d = this.byHandle.get(id);
    if (!d) return null;
    const node = this.nodes.find((n) => n.id === d.id);
    const body = this.bodies.get(d.id)?.body ?? '';
    return { ref: this.ref(d), body, layout: (node?.meta?.layout === 'canvas' ? 'canvas' : 'flow') as 'flow' | 'canvas', nodeId: d.id };
  }

  sections(): SectionRef[] {
    const out: SectionRef[] = [];
    for (const n of this.nodes) {
      if (n.kind !== 'folder' || n.dirty === 'trash' || n.parentId === this.ix.rootId) continue;
      const path = pathTo(this.ix, n.id);
      if (path.length < 2 || RESERVED_ROOT_FOLDERS.has(path[0].name) || roleOf(this.ix, n) !== 'section') continue;
      out.push({ id: n.id, path: path.map((p) => p.name).join(' / ') });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  findSection(path: string) {
    const want = path.trim().toLowerCase().replace(/\s*[/>›]\s*/g, ' / ');
    const all = this.sections();
    const exact = all.find((s) => s.path.toLowerCase() === want);
    if (exact) return { section: exact, candidates: [] };
    const ends = all.filter((s) => s.path.toLowerCase().endsWith(' / ' + want) || s.path.toLowerCase() === want);
    if (ends.length === 1) return { section: ends[0], candidates: [] };
    return { candidates: ends.length ? ends : all.slice(0, 40) };
  }
}

export async function loadNotes(db: JNoteDB, rootId: string): Promise<LocalNotes> {
  const [nodes, bodies, extracted] = await Promise.all([db.nodes.toArray(), db.bodies.toArray(), db.extracted.toArray()]);
  return new LocalNotes(nodes, new Map(bodies.map((b) => [b.id, b])), rootId, extracted);
}
