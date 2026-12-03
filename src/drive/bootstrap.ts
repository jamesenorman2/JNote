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
  ['Daily'],
  ['.jnote'],
  ['.jnote', 'trash'],
  ['.jnote', 'extracted'],
  ['.jnote', 'import-report'],
  ['.jnote', 'archive'],
];

export const README_FOR_AI_NAME = 'README-for-AI.md';

export const README_FOR_AI = `# JNote: notes for AI assistants

This folder is the data store for **JNote**, James's personal notebook app.
You may read and edit these files. Please follow these rules so the app stays consistent.

## Layout
- Each top-level folder is a **notebook**. Folders inside it are **section groups** or **sections**.
- A section folder contains one \`.md\` file per **page**, plus an \`_attachments/<page id>/\` folder for that page's images and files.
  In a page, refer to them with a relative path, e.g. \`![alt](_attachments/<page id>/photo.png)\` or \`[plan.pdf](_attachments/<page id>/plan.pdf)\`.
- \`_notebook.json\`, \`_group.json\` and \`_section.json\` hold colours and ordering. Don't edit these unless asked.
- \`Inbox/\` receives captured email and web clips. \`Daily/YYYY/MM/YYYY-MM-DD.md\` are daily notes.
- \`.jnote/\` is app data (recycle bin, caches, import logs). Don't edit it.

## Editing pages
- Pages are Markdown with a YAML header (\`id\`, \`title\`, \`created\`, \`modified\`, \`tags\`, \`layout\`).
- **Keep the \`id\` unchanged.** Links between pages depend on it. New pages may omit \`id\`; JNote assigns one.
- To-dos are \`- [ ]\` / \`- [x]\`. Tags go in the \`tags:\` list.
- A page with \`layout: canvas\` has a sibling \`<name>.canvas.json\` with box positions. Edit the \`.md\` text only;
  JNote reconciles the layout.
- To delete a page, move it to \`.jnote/trash/\` rather than deleting it outright.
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

  if (!(await drive.findFile(root.folder.id, README_FOR_AI_NAME))) {
    await drive.createTextFile(root.folder.id, README_FOR_AI_NAME, README_FOR_AI);
    created.push(`${loc.folder}/${README_FOR_AI_NAME}`);
  }

  return { parent: parent.folder, root: root.folder, created };
}
