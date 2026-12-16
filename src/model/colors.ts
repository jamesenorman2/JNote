/**
 * Bookmark colours for folders and pages (tabs and sidebar dots). Stored as a short name: `color` in a page's front matter,
 * `color` in a folder's sidecar (.jnote/folders/<id>.json). Older values may be hex (#rrggbb, e.g. from OneNote) and are shown as-is.
 */
export const BOOKMARK_COLORS = [
  { id: 'red', label: 'Red' },
  { id: 'orange', label: 'Orange' },
  { id: 'yellow', label: 'Yellow' },
  { id: 'green', label: 'Green' },
  { id: 'teal', label: 'Teal' },
  { id: 'blue', label: 'Blue' },
  { id: 'purple', label: 'Purple' },
  { id: 'pink', label: 'Pink' },
  { id: 'grey', label: 'Grey' },
] as const;

export type BookmarkColor = (typeof BOOKMARK_COLORS)[number]['id'];

/** The CSS colour for a stored value, or undefined for none / unknown. */
export function cssColor(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  if (/^#[0-9a-f]{3,8}$/i.test(value)) return value;
  return BOOKMARK_COLORS.some((c) => c.id === value) ? `var(--bm-${value})` : undefined;
}
