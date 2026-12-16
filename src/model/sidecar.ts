/**
 * A folder's colour and the order of its children ("sidecar").
 * Stored in `.jnote/folders/<folder's Drive id>.json` (with a `role` field), so the notebook folders in Drive hold only pages
 * and folders, and a folder keeps its order and colour when renamed or moved.
 * Older versions kept it inside the folder as _notebook.json / _group.json / _section.json ("legacy"); those are still read
 * and moved across by the sync engine.
 */
export type SidecarRole = 'notebook' | 'group' | 'section';

export const SIDECAR_NAMES: Record<string, SidecarRole> = {
  '_notebook.json': 'notebook',
  '_group.json': 'group',
  '_section.json': 'section',
};

export const sidecarFileName = (role: SidecarRole): string => `_${role}.json`;

/** `.jnote/<META_DIR>/` holds every folder's sidecar. */
export const META_DIR = 'folders';
export const metaFileName = (folderId: string): string => `${folderId}.json`;
/** The folder id a file in `.jnote/folders` belongs to, or undefined for anything else. */
export const metaFolderOf = (name: string): string | undefined => (/^[^/]+\.json$/.test(name) ? name.slice(0, -5) : undefined);

const ROLES: SidecarRole[] = ['notebook', 'group', 'section'];
/** Split the stored JSON into the sidecar the app uses and the folder's role. */
export function splitRole(s: Sidecar): { sidecar: Sidecar; role?: SidecarRole } {
  const { role, ...rest } = s as Sidecar & { role?: unknown };
  return { sidecar: rest, role: ROLES.includes(role as SidecarRole) ? (role as SidecarRole) : undefined };
}

/** Page entry in a section's order list; `level` is the subpage indent (0 = top level). */
export interface PageOrderEntry {
  id: string;
  level: number;
}

export interface Sidecar {
  color?: string;
  /** Notebooks: position among the notebooks (0 = first). Unset ones follow, by name. */
  order?: number;
  /** Sections/groups: child folder names in display order. */
  folders?: string[];
  /** Sections: pages in display order with indent level. */
  pages?: PageOrderEntry[];
  [extra: string]: unknown;
}

export function parseSidecar(text: string): Sidecar {
  try {
    const data = JSON.parse(text) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const s = data as Sidecar;
    if (s.folders !== undefined && !Array.isArray(s.folders)) delete s.folders;
    if (s.order !== undefined && typeof s.order !== 'number') delete s.order;
    if (Array.isArray(s.pages)) {
      s.pages = s.pages
        .filter((e): e is PageOrderEntry => !!e && typeof e === 'object' && typeof (e as PageOrderEntry).id === 'string')
        .map((e) => ({ id: e.id, level: Math.max(0, Math.min(3, Number(e.level) || 0)) }));
    } else {
      delete s.pages;
    }
    return s;
  } catch {
    return {};
  }
}

export const serializeSidecar = (s: Sidecar): string => JSON.stringify(s, null, 2) + '\n';
