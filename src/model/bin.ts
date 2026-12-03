export const APP_DIR = '.jnote';
export const TRASH_DIR = 'trash';

/** Drive allows 124 bytes per property (key + value), so values are kept short. */
const clip = (s: string, n: number) => (new TextEncoder().encode(s).length <= n ? s : [...s].reduce((o, c) => (new TextEncoder().encode(o + c).length <= n ? o + c : o), '') + '…');

/** Notes on a file moved to the bin, so it can be put back where it came from. */
export function trashProps(kind: 'page' | 'folder', fromId: string, fromPath: string, at: Date): Record<string, string> {
  return { jkind: kind, jfrom: fromId, jpath: clip(fromPath, 100), jat: at.toISOString() };
}

export interface BinItem {
  id: string;
  name: string;
  kind: 'page' | 'folder';
  fromId?: string;
  fromPath?: string;
  deletedAt?: string;
}

export function binItemFrom(f: { id: string; name: string; mimeType: string; appProperties?: Record<string, string> }): BinItem {
  const p = f.appProperties ?? {};
  const folder = f.mimeType === 'application/vnd.google-apps.folder';
  return {
    id: f.id,
    name: folder ? f.name : f.name.replace(/\.md$/i, ''),
    kind: p.jkind === 'page' || p.jkind === 'folder' ? p.jkind : folder ? 'folder' : 'page',
    fromId: p.jfrom,
    fromPath: p.jpath,
    deletedAt: p.jat,
  };
}
