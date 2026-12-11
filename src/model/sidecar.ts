/**
 * Marker/ordering files that sit inside folders:
 *   _notebook.json (top-level folder), _group.json (section group), _section.json (section).
 * They hold the colour and the order of the folder's children.
 */
export type SidecarRole = 'notebook' | 'group' | 'section';

export const SIDECAR_NAMES: Record<string, SidecarRole> = {
  '_notebook.json': 'notebook',
  '_group.json': 'group',
  '_section.json': 'section',
};

export const sidecarFileName = (role: SidecarRole): string => `_${role}.json`;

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
