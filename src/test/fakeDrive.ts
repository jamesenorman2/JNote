import { DriveError, FOLDER_MIME, type ChangesPage, type DriveApi, type DriveFile, type DriveRevision } from '../drive/client';

interface FFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  content: string;
  blob?: Blob;
  version: number;
  trashed: boolean;
  appProperties?: Record<string, string>;
  linkShared?: boolean;
}

/** In-memory stand-in for Drive that implements what the sync engine needs, including the changes feed. */
export class FakeDrive implements DriveApi {
  files = new Map<string, FFile>();
  /** When true every call fails like a lost connection. */
  offline = false;
  calls: string[] = [];
  /** Runs before every call (tests use it to slip in another device's save at an exact moment). */
  beforeCall?: (call: string) => void;
  /** File id -> its saved versions, oldest first. */
  revisions = new Map<string, Array<{ id: string; modifiedTime: string; content: string; keepForever: boolean }>>();
  private seq = 0;
  private n = 0;
  private log: Array<{ seq: number; id: string }> = [];

  constructor() {
    this.files.set('root', { id: 'root', name: 'JNote', mimeType: FOLDER_MIME, parents: [], content: '', version: 1, trashed: false });
  }

  private net(call: string): void {
    this.calls.push(call);
    this.beforeCall?.(call);
    if (this.offline) throw new TypeError('Failed to fetch');
  }
  private touch(f: FFile): void {
    f.version++;
    this.log.push({ seq: ++this.seq, id: f.id });
  }
  private view(f: FFile): DriveFile {
    return { id: f.id, name: f.name, mimeType: f.mimeType, parents: [...f.parents], version: String(f.version), trashed: f.trashed, appProperties: f.appProperties, webViewLink: `https://docs.example/${f.id}` };
  }
  private get(id: string): FFile {
    const f = this.files.get(id);
    if (!f) throw new DriveError('File not found', 404);
    return f;
  }

  // ---- helpers for tests (act like someone else editing Drive) ---------------------------
  addFolder(parent: string, name: string): string {
    const f: FFile = { id: `d${++this.n}`, name, mimeType: FOLDER_MIME, parents: [parent], content: '', version: 0, trashed: false };
    this.files.set(f.id, f);
    this.touch(f);
    return f.id;
  }
  addFile(parent: string, name: string, content: string): string {
    const f: FFile = { id: `d${++this.n}`, name, mimeType: 'text/markdown', parents: [parent], content, version: 0, trashed: false };
    this.files.set(f.id, f);
    this.touch(f);
    this.snapshot(f);
    return f.id;
  }
  private snapshot(f: FFile): void {
    const list = this.revisions.get(f.id) ?? [];
    list.push({ id: `r${list.length + 1}`, modifiedTime: new Date(Date.UTC(2026, 0, 1, 0, list.length)).toISOString(), content: f.content, keepForever: false });
    this.revisions.set(f.id, list);
  }
  edit(id: string, content: string): void {
    this.get(id).content = content;
    this.touch(this.get(id));
    this.snapshot(this.get(id));
  }
  remove(id: string): void {
    this.get(id).trashed = true;
    this.touch(this.get(id));
  }
  /** A folder's details (colour, order) as stored in .jnote/folders/<id>.json, or undefined. */
  sidecarOf(root: string, folderId: string): (Record<string, unknown> & { pages?: Array<{ id: string; level: number }> }) | undefined {
    const dot = this.child(root, '.jnote');
    const dir = dot && this.child(dot.id, 'folders');
    const f = dir && this.child(dir.id, `${folderId}.json`);
    return f ? JSON.parse(f.content) : undefined;
  }
  child(parent: string, name: string): FFile | undefined {
    return [...this.files.values()].find((f) => f.parents.includes(parent) && f.name === name && !f.trashed);
  }
  text(id: string): string {
    return this.get(id).content;
  }

  // ---- DriveApi --------------------------------------------------------------------------
  async listChildren(folderId: string): Promise<DriveFile[]> {
    this.net('listChildren');
    return [...this.files.values()].filter((f) => f.parents.includes(folderId) && !f.trashed).map((f) => this.view(f));
  }
  async findFolder(parentId: string, name: string): Promise<DriveFile | null> {
    this.net('findFolder');
    const f = [...this.files.values()].find((x) => x.parents.includes(parentId) && x.name === name && x.mimeType === FOLDER_MIME && !x.trashed);
    return f ? this.view(f) : null;
  }
  async findFile(parentId: string, name: string): Promise<DriveFile | null> {
    this.net('findFile');
    const f = [...this.files.values()].find((x) => x.parents.includes(parentId) && x.name === name && !x.trashed);
    return f ? this.view(f) : null;
  }
  async downloadBlob(id: string): Promise<Blob> {
    this.net('downloadBlob');
    const f = this.get(id);
    return f.blob ?? new Blob([f.content]);
  }
  async createBinaryFile(parentId: string, name: string, data: Blob, mimeType: string): Promise<DriveFile> {
    this.net('createBinaryFile');
    const f = this.get(this.addFile(parentId, name, ''));
    f.blob = data;
    f.mimeType = mimeType;
    return this.view(f);
  }
  async getFile(id: string): Promise<DriveFile> {
    this.net('getFile');
    return this.view(this.get(id));
  }
  async downloadText(id: string): Promise<string> {
    this.net('downloadText');
    return this.get(id).content;
  }
  async createFolder(parentId: string, name: string): Promise<DriveFile> {
    this.net('createFolder');
    return this.view(this.get(this.addFolder(parentId, name)));
  }
  async createTextFile(parentId: string, name: string, content: string, mimeType = 'text/markdown'): Promise<DriveFile> {
    this.net('createTextFile');
    const f = this.get(this.addFile(parentId, name, content));
    f.mimeType = mimeType;
    return this.view(f);
  }
  async createConvertedDoc(parentId: string, name: string, html: string): Promise<DriveFile> {
    this.net('createConvertedDoc');
    const f = this.get(this.addFile(parentId, name, html));
    f.mimeType = 'application/vnd.google-apps.document';
    return this.view(f);
  }
  /** Set by shareWithLink; tests read it to see who can open a file. */
  async shareWithLink(id: string): Promise<void> {
    this.net('shareWithLink');
    this.get(id).linkShared = true;
  }
  async stopSharing(id: string): Promise<void> {
    this.net('stopSharing');
    this.get(id).linkShared = false;
  }
  async updateTextFile(id: string, content: string): Promise<DriveFile> {
    this.net('updateTextFile');
    this.edit(id, content);
    return this.view(this.get(id));
  }
  async rename(id: string, name: string): Promise<DriveFile> {
    this.net('rename');
    this.get(id).name = name;
    this.touch(this.get(id));
    return this.view(this.get(id));
  }
  async move(id: string, from: string, to: string, appProperties?: Record<string, string>): Promise<DriveFile> {
    this.net('move');
    const f = this.get(id);
    if (appProperties) f.appProperties = { ...f.appProperties, ...appProperties };
    f.parents = f.parents.filter((p) => p !== from).concat(to);
    this.touch(f);
    return this.view(f);
  }
  async trash(id: string): Promise<void> {
    this.net('trash');
    this.remove(id);
  }
  async searchFullText(query: string, limit = 30): Promise<DriveFile[]> {
    this.net('searchFullText');
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return [...this.files.values()]
      .filter((f) => !f.trashed && f.mimeType !== FOLDER_MIME && words.every((w) => `${f.name} ${f.content}`.toLowerCase().includes(w)))
      .slice(0, limit)
      .map((f) => this.view(f));
  }
  async listRevisions(id: string): Promise<DriveRevision[]> {
    this.net('listRevisions');
    this.get(id);
    return (this.revisions.get(id) ?? []).map((r) => ({ id: r.id, modifiedTime: r.modifiedTime, keepForever: r.keepForever })).reverse();
  }
  async downloadRevisionText(id: string, revId: string): Promise<string> {
    this.net('downloadRevisionText');
    const r = this.revisions.get(id)?.find((x) => x.id === revId);
    if (!r) throw new DriveError('Revision not found', 404);
    return r.content;
  }
  async setRevisionKeep(id: string, revId: string, keep: boolean): Promise<void> {
    this.net('setRevisionKeep');
    const r = this.revisions.get(id)?.find((x) => x.id === revId);
    if (!r) throw new DriveError('Revision not found', 404);
    r.keepForever = keep;
  }
  async getStartPageToken(): Promise<string> {
    this.net('getStartPageToken');
    return String(this.seq);
  }
  async listChanges(token: string): Promise<ChangesPage> {
    this.net('listChanges');
    const ids = [...new Set(this.log.filter((l) => l.seq > Number(token)).map((l) => l.id))];
    return {
      changes: ids.map((id) => ({ fileId: id, removed: false, file: this.view(this.get(id)) })),
      newStartPageToken: String(this.seq),
    };
  }
}
