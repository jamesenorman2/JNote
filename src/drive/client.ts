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
}

export type TokenProvider = () => Promise<string>;
export type Fetch = typeof fetch;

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

const FILE_FIELDS = 'id,name,mimeType,modifiedTime,size,webViewLink';

export class DriveClient {
  constructor(
    private readonly getToken: TokenProvider,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
  ) {}

  private async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const token = await this.getToken();
    const res = await this.fetchImpl(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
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
}
