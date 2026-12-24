/**
 * A tidy-up plan: where folders and pages should live. It is a private file in Drive (`.jnote/tidy-plan.json`), never part
 * of the app, and is only ever shown and applied when the person presses the button.
 */
export const PLAN_FILE = 'tidy-plan.json';

export interface TidyPlan {
  id: string;
  /** What the new notebooks are for, in the order they should be listed. */
  notebooks: Array<{ name: string; about?: string }>;
  /** `from` is a folder's id, or its path ("Work/Plans"). `to` is its new path; an existing folder there takes in the contents. */
  folders: Array<{ from: string; to: string }>;
  /** Single pages: a new folder path, a new title, or both. */
  pages: Array<{ id: string; to?: string; title?: string }>;
  /** Pages that overlap: one new page is made with everything from all of them. */
  merges: Array<{ ids: string[]; title: string; to?: string }>;
  /** Folders that nothing here may touch: not their notes, not what is inside. */
  leave: string[];
}

export const splitPath = (p: string): string[] => p.split('/').map((s) => s.trim()).filter(Boolean);

const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** Reads the file, dropping anything malformed. Undefined when it isn't a plan at all. */
export function parsePlan(text: string): TidyPlan | undefined {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object' || !str(o.id)) return undefined;
  const okPath = (v: unknown): v is string => str(v) && splitPath(v).length > 0 && splitPath(v)[0] !== '.jnote';
  return {
    id: o.id,
    notebooks: list(o.notebooks).filter((n) => str(n.name)).map((n) => ({ name: n.name as string, about: str(n.about) ? n.about : undefined })),
    folders: list(o.folders).filter((f) => str(f.from) && okPath(f.to)).map((f) => ({ from: f.from as string, to: f.to as string })),
    pages: list(o.pages)
      .filter((p) => str(p.id) && (okPath(p.to) || str(p.title)))
      .map((p) => ({ id: p.id as string, to: okPath(p.to) ? p.to : undefined, title: str(p.title) ? p.title : undefined })),
    merges: list(o.merges)
      .filter((m) => str(m.title) && Array.isArray(m.ids) && m.ids.filter(str).length > 1)
      .map((m) => ({ ids: (m.ids as unknown[]).filter(str), title: m.title as string, to: okPath(m.to) ? m.to : undefined })),
    leave: Array.isArray(o.leave) ? o.leave.filter(str) : [],
  };
}
