import type { DriveClient, DriveFile } from './client';

export interface JNoteLocation {
  /** Folder in the root of My Drive that holds JNote, e.g. "0 - Ai Brain". */
  parentFolder: string;
  /** JNote's own folder name, e.g. "JNote". */
  folder: string;
}

/** Standard layout from docs/BRIEF.md §5. Paths are relative to the JNote folder. */
export const STANDARD_FOLDERS: readonly string[][] = [
  ['Inbox'],
  ['.jnote'],
  ['.jnote', 'trash'],
  ['.jnote', 'extracted'],
  ['.jnote', 'import-report'],
  ['.jnote', 'archive'],
];

export const README_FOR_AI_NAME = 'README-for-AI.md';

export const README_VERSION = 4;
const README_MARK = `<!-- jnote-readme: ${README_VERSION} -->`;

export const README_FOR_AI = `${README_MARK}
# JNote: notes for AI assistants

This folder is the data store for **JNote**, James's personal notebook app.
You may read and edit these files. Please follow these rules so the app stays consistent.

## Layout
- Each top-level folder is an area of the user's work (for example Projects, Proposals or a Handbook). Folders can be nested inside it to any depth,
  and any folder can hold pages and other folders.
- A folder contains one \`.md\` file per **page**, plus an \`_attachments/<page id>/\` folder for those pages' images and files.
  In a page, refer to them with a relative path, e.g. \`![alt](_attachments/<page id>/photo.png)\` or \`[plan.pdf](_attachments/<page id>/plan.pdf)\`.
- Colours and the order of pages and folders are kept in \`.jnote/folders/<folder's Drive id>.json\`, not in the folders themselves.
  You don't need to touch them: a page or folder that isn't listed there just appears at the end, by name.
  (Older versions used \`_notebook.json\` / \`_section.json\` / \`_group.json\` inside the folders; the app moves those across by itself.)
- \`Inbox/\` receives captured email and web clips.
- \`.jnote/\` is app data (folder colours and order, recycle bin, caches, import logs). Don't edit it.

## Editing pages
- Pages are Markdown with a YAML header (\`id\`, \`title\`, \`created\`, \`modified\`, \`tags\`, \`layout\`).
- **Keep the \`id\` unchanged.** Links between pages depend on it. New pages may omit \`id\`; JNote assigns one.
- To-dos are \`- [ ]\` / \`- [x]\`. Tags go in the \`tags:\` list.
- A page with \`layout: canvas\` is a set of free-placed text boxes. The body holds each box's Markdown in order,
  separated by a line \`<!-- block -->\`; the header's \`canvas: [[x, y, width, height], ...]\` holds one entry per box in the same order.
  You can edit the text and add or remove blocks; blocks without a position are stacked below the others. Keep the separators.
- Imported OneNote pages carry \`onenote_id\` in the header. Leave it alone.
- To delete a page, move it to \`.jnote/trash/\` rather than deleting it outright (JNote's Bin lists what is there).
- To add a note for the user to file later, create a \`.md\` file in \`Inbox/\`.
`;

export interface BootstrapResult {
  parent: DriveFile;
  root: DriveFile;
  /** Human-readable list of what was created this run (empty if everything existed). */
  created: string[];
}

/**
 * Find or create <My Drive>/<parentFolder>/<folder> and the standard subfolders inside it.
 * Safe to run repeatedly: it only creates what is missing.
 */
export async function ensureJNoteRoot(drive: DriveClient, loc: JNoteLocation): Promise<BootstrapResult> {
  const created: string[] = [];

  const parent = await drive.ensureFolder('root', loc.parentFolder);
  if (parent.created) created.push(loc.parentFolder);

  const root = await drive.ensureFolder(parent.folder.id, loc.folder);
  if (root.created) created.push(`${loc.parentFolder}/${loc.folder}`);

  const ids = new Map<string, string>([['', root.folder.id]]);
  for (const path of STANDARD_FOLDERS) {
    const parentId = ids.get(path.slice(0, -1).join('/'));
    if (!parentId) throw new Error(`Folder order error at ${path.join('/')}`);
    const r = await drive.ensureFolder(parentId, path[path.length - 1]);
    ids.set(path.join('/'), r.folder.id);
    if (r.created) created.push(`${loc.folder}/${path.join('/')}`);
  }

  const readme = await drive.findFile(root.folder.id, README_FOR_AI_NAME);
  if (!readme) {
    await drive.createTextFile(root.folder.id, README_FOR_AI_NAME, README_FOR_AI);
    created.push(`${loc.folder}/${README_FOR_AI_NAME}`);
  } else if (!(await drive.downloadText(readme.id)).includes(README_MARK)) {
    // An older copy of these instructions: bring it up to date (the file belongs to the app).
    await drive.updateTextFile(readme.id, README_FOR_AI);
    created.push(`${loc.folder}/${README_FOR_AI_NAME} (updated)`);
  }

  return { parent: parent.folder, root: root.folder, created };
}
