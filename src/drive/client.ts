/**
 * Minimal Google Drive v3 client built on fetch.
 * Token handling is injected so the client can be tested without a browser.
 */

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  /** Drive's monotonically increasing version; changes on any edit, including renames and moves. */
  version?: string;
  parents?: string[];
  trashed?: boolean;
  /** Small key/value tags JNote sets on files (e.g. where a deleted item came from). */
  appProperties?: Record<string, string>;
}

export interface DriveRevision {
  id: string;
  modifiedTime: string;
  keepForever?: boolean;
  size?: string;
  lastModifyingUser?: { displayName?: string };
}

export interface DriveChange {
  fileId: string;
  removed: boolean;
  file?: DriveFile;
}

export interface ChangesPage {
  changes: DriveChange[];
  /** Pass to the next call when there are more pages. */
  nextPageToken?: string;
  /** Present on the last page: store it and use it for the next poll. */
  newStartPageToken?: string;
}

/** What the sync engine needs from Drive. DriveClient is the real implementation; tests use an in-memory fake. */
export interface DriveApi {
  listChildren(folderId: string): Promise<DriveFile[]>;
  findFolder(parentId: string, name: string): Promise<DriveFile | null>;
  findFile(parentId: string, name: string): Promise<DriveFile | null>;
  getFile(fileId: string): Promise<DriveFile>;
  downloadText(fileId: string): Promise<string>;
  downloadBlob(fileId: string): Promise<Blob>;
  createBinaryFile(parentId: string, name: string, data: Blob, mimeType: string): Promise<DriveFile>;
  createFolder(parentId: string, name: string): Promise<DriveFile>;
  createTextFile(parentId: string, name: string, content: string, mimeType?: string): Promise<DriveFile>;
  updateTextFile(fileId: string, content: string, mimeType?: string): Promise<DriveFile>;
  rename(fileId: string, name: string): Promise<DriveFile>;
  move(fileId: string, fromParentId: string, toParentId: string, appProperties?: Record<string, string>): Promise<DriveFile>;
  trash(fileId: string): Promise<void>;
  /** Upload HTML and let Drive turn it into a Google Doc (renders in any browser, no sign-in needed once shared). */
  createConvertedDoc(parentId: string, name: string, html: string): Promise<DriveFile>;
  /** Anyone with the link can view (not edit). */
  shareWithLink(fileId: string): Promise<void>;
  /** Remove the link-sharing permission again. */
  stopSharing(fileId: string): Promise<void>;
  /** Files anywhere in Drive whose content (including text Drive reads out of PDFs and images) contains the words. */
  searchFullText(query: string, limit?: number): Promise<DriveFile[]>;
  listRevisions(fileId: string): Promise<DriveRevision[]>;
  downloadRevisionText(fileId: string, revisionId: string): Promise<string>;
  setRevisionKeep(fileId: string, revisionId: string, keep: boolean): Promise<void>;
  getStartPageToken(): Promise<string>;
  listChanges(pageToken: string): Promise<ChangesPage>;
}

export type TokenProvider = () => Promise<string>;
export type Fetch = typeof fetch;

/** Thrown when we cannot get a valid Google access token (user must sign in again). */
export class AuthError extends Error {
  constructor(message = 'Please sign in again') {
    super(message);
    this.name = 'AuthError';
  }
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

/** Escape a value for use inside a single-quoted Drive query string. */
export function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

const FILE_FIELDS = 'id,name,mimeType,modifiedTime,size,webViewLink,version,parents,trashed,appProperties';

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 6;

export class DriveClient implements DriveApi {
  constructor(
    private readonly getToken: TokenProvider,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
    /** Injectable so tests do not really wait. */
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /**
   * fetch with Google's recommended backoff: rate-limit (429, or 403 with a rate-limit reason) and server errors
   * are retried with growing delays, so a big import is slowed down instead of failing. Offline errors are not retried.
   */
  private async send(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const token = await this.getToken();
      const res = await this.fetchImpl(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
      });
      if (res.ok || attempt >= MAX_ATTEMPTS) return res;
      let retry = RETRY_STATUS.has(res.status);
      if (res.status === 403) {
        try {
          const body = (await res.clone().json()) as { error?: { errors?: Array<{ reason?: string }>; status?: string } };
          const reasons = (body.error?.errors ?? []).map((e) => e.reason ?? '');
          retry = reasons.some((r) => /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(r)) || /RESOURCE_EXHAUSTED/.test(body.error?.status ?? '');
        } catch {
          /* not a rate-limit body */
        }
      }
      if (!retry) return res;
      const after = Number(res.headers.get('Retry-After'));
      const wait = Number.isFinite(after) && after > 0 ? after * 1000 : Math.min(32000, 1000 * 2 ** (attempt - 1)) + Math.random() * 400;
      await this.sleep(wait);
    }
  }

  private async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.send(url, init);
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        detail = body.error?.message ?? detail;
      } catch {
        /* non-JSON error body */
      }
      throw new DriveError(`Drive API ${res.status}: ${detail}`, res.status);
    }
    return (await res.json()) as T;
  }

  private async requestText(url: string): Promise<string> {
    const res = await this.send(url);
    if (!res.ok) throw new DriveError(`Drive API ${res.status}: ${res.statusText}`, res.status);
    return res.text();
  }

  /** Current Google account, as Drive sees it. */
  async about(): Promise<{ displayName: string; emailAddress: string }> {
    const r = await this.request<{ user: { displayName: string; emailAddress: string } }>(
      `${API}/about?fields=user(displayName,emailAddress)`,
    );
    return r.user;
  }

  /** Run a Drive search query, following every page of results. */
  async list(q: string, orderBy = 'folder,name'): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q,
        orderBy,
        pageSize: '1000',
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        spaces: 'drive',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const r = await this.request<{ files: DriveFile[]; nextPageToken?: string }>(
        `${API}/files?${params}`,
      );
      files.push(...r.files);
      pageToken = r.nextPageToken;
    } while (pageToken);
    return files;
  }

  /** Children of a folder (not trashed). */
  listChildren(folderId: string): Promise<DriveFile[]> {
    return this.list(`${quote(folderId)} in parents and trashed = false`);
  }

  /** Find a direct child folder by exact name. Returns the oldest if several exist. */
  async findFolder(parentId: string, name: string): Promise<DriveFile | null> {
    const found = await this.list(
      `${quote(parentId)} in parents and name = ${quote(name)} and mimeType = ${quote(FOLDER_MIME)} and trashed = false`,
      'createdTime',
    );
    return found[0] ?? null;
  }

  async findFile(parentId: string, name: string): Promise<DriveFile | null> {
    const found = await this.list(
      `${quote(parentId)} in parents and name = ${quote(name)} and trashed = false`,
      'createdTime',
    );
    return found[0] ?? null;
  }

  createFolder(parentId: string, name: string): Promise<DriveFile> {
    return this.request<DriveFile>(`${API}/files?fields=${FILE_FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
  }

  async ensureFolder(parentId: string, name: string): Promise<{ folder: DriveFile; created: boolean }> {
    const existing = await this.findFolder(parentId, name);
    if (existing) return { folder: existing, created: false };
    return { folder: await this.createFolder(parentId, name), created: true };
  }

  /** Create a small text file (multipart upload). */
  createTextFile(parentId: string, name: string, content: string, mimeType = 'text/markdown'): Promise<DriveFile> {
    const boundary = `jnote-${Math.random().toString(36).slice(2)}`;
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: [parentId], mimeType }) +
      `\r\n--${boundary}\r\nContent-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
      content +
      `\r\n--${boundary}--`;
    return this.request<DriveFile>(`${UPLOAD_API}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** Create a Google Doc from HTML (Drive converts it on upload). */
  createConvertedDoc(parentId: string, name: string, html: string): Promise<DriveFile> {
    const boundary = `jnote-${Math.random().toString(36).slice(2)}`;
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: [parentId], mimeType: 'application/vnd.google-apps.document' }) +
      `\r\n--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n` +
      html +
      `\r\n--${boundary}--`;
    return this.request<DriveFile>(`${UPLOAD_API}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  async shareWithLink(fileId: string): Promise<void> {
    await this.request(`${API}/files/${encodeURIComponent(fileId)}/permissions?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }),
    });
  }

  async stopSharing(fileId: string): Promise<void> {
    const list = await this.request<{ permissions?: Array<{ id: string; type: string }> }>(`${API}/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type)`);
    for (const perm of list.permissions ?? []) {
      if (perm.type !== 'anyone') continue;
      const res = await this.send(`${API}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(perm.id)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new DriveError(`Drive API ${res.status}: ${res.statusText}`, res.status);
    }
  }

  getFile(fileId: string): Promise<DriveFile> {
    return this.request<DriveFile>(`${API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}`);
  }

  downloadText(fileId: string): Promise<string> {
    return this.requestText(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  }

  async downloadBlob(fileId: string): Promise<Blob> {
    const res = await this.send(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
    if (!res.ok) throw new DriveError(`Drive API ${res.status}: ${res.statusText}`, res.status);
    return res.blob();
  }

  /** Upload a binary file (image, PDF, …) using a multipart request. */
  createBinaryFile(parentId: string, name: string, data: Blob, mimeType: string): Promise<DriveFile> {
    const boundary = `jnote-${Math.random().toString(36).slice(2)}`;
    const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parentId], mimeType })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
    const body = new Blob([head, data, `\r\n--${boundary}--`]);
    return this.request<DriveFile>(`${UPLOAD_API}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** Replace a file's content (and optionally nothing else). */
  updateTextFile(fileId: string, content: string, mimeType = 'text/markdown'): Promise<DriveFile> {
    return this.request<DriveFile>(
      `${UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FILE_FIELDS}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': `${mimeType}; charset=UTF-8` },
        body: content,
      },
    );
  }

  private patchMetadata(fileId: string, body: object, extraQuery = ''): Promise<DriveFile> {
    return this.request<DriveFile>(
      `${API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}${extraQuery}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  rename(fileId: string, name: string): Promise<DriveFile> {
    return this.patchMetadata(fileId, { name });
  }

  move(fileId: string, fromParentId: string, toParentId: string, appProperties?: Record<string, string>): Promise<DriveFile> {
    const q = `&addParents=${encodeURIComponent(toParentId)}&removeParents=${encodeURIComponent(fromParentId)}`;
    return this.patchMetadata(fileId, appProperties ? { appProperties } : {}, q);
  }

  /** Move to Drive's bin (recoverable). Never permanently deletes. */
  async trash(fileId: string): Promise<void> {
    await this.patchMetadata(fileId, { trashed: true });
  }

  async searchFullText(query: string, limit = 30): Promise<DriveFile[]> {
    const params = new URLSearchParams({
      q: `fullText contains ${quote(query)} and trashed = false and mimeType != ${quote(FOLDER_MIME)}`,
      pageSize: String(limit),
      fields: `files(${FILE_FIELDS})`,
      spaces: 'drive',
    });
    return (await this.request<{ files: DriveFile[] }>(`${API}/files?${params}`)).files;
  }

  async listRevisions(fileId: string): Promise<DriveRevision[]> {
    const r = await this.request<{ revisions?: DriveRevision[] }>(
      `${API}/files/${encodeURIComponent(fileId)}/revisions?pageSize=200&fields=revisions(id,modifiedTime,keepForever,size,lastModifyingUser(displayName))`,
    );
    return (r.revisions ?? []).slice().reverse(); // newest first
  }

  downloadRevisionText(fileId: string, revisionId: string): Promise<string> {
    return this.requestText(`${API}/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?alt=media`);
  }

  async setRevisionKeep(fileId: string, revisionId: string, keep: boolean): Promise<void> {
    await this.request(`${API}/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?fields=id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepForever: keep }),
    });
  }

  async getStartPageToken(): Promise<string> {
    const r = await this.request<{ startPageToken: string }>(`${API}/changes/startPageToken`);
    return r.startPageToken;
  }

  listChanges(pageToken: string): Promise<ChangesPage> {
    const params = new URLSearchParams({
      pageToken,
      pageSize: '1000',
      includeRemoved: 'true',
      restrictToMyDrive: 'true',
      spaces: 'drive',
      fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
    });
    return this.request<ChangesPage>(`${API}/changes?${params}`);
  }
}
