# Noted.

A personal OneNote replacement: an installable web app (PC, phone, tablet, Windows desktop) that keeps every note as a
Markdown file in Google Drive under `0 - Ai Brain/JNote`, so any other tool (or AI) can read them too.
Live at https://jnote-omega.vercel.app. The brief is in [docs/BRIEF.md](docs/BRIEF.md), what's next in [docs/ROADMAP.md](docs/ROADMAP.md).

(The repository, the Drive folder and some storage keys are still called JNote on purpose: renaming them would break existing notes.)

## What it does
- **Library**: notebooks, folders inside folders to any depth, pages with sub-pages; drag to reorder or move; bookmark colours; pinned, recent and smart lists.
- **Pages**: a rich Markdown editor (headings, lists, to-dos, tables, links, code, pictures with resize/crop, attachments), or a free-form canvas page.
- **Find**: the search box at the top finds any page, folder or text inside attachments (PDF, Office, pictures by OCR) in milliseconds; tags and to-dos views.
- **Works offline**: a full copy lives on the device and syncs with Drive; edits made on two devices are merged, and a clash keeps both versions.
- **Safety nets**: Undo/Redo, Undo after delete or move, a Bin, and page history from Drive's revisions.
- **Capture**: browser bookmark, phone share menu, iPhone shortcut and a Gmail label all send things to the Inbox.
- **Ask and AI**: ask questions about your notes, tidy or summarise a page; Claude only proposes changes, you accept them.
- **Share and print**: a read-only Google Doc link to a page or folder; print or save as PDF.
- **Import from OneNote**: see [docs/IMPORT-ONENOTE.md](docs/IMPORT-ONENOTE.md) and the checklist in [docs/MIGRATION.md](docs/MIGRATION.md).
- **Settings** (More → Settings…): folder cards, tabs, clickable path, previous/next, three columns, smart lists.

## Develop
```bash
npm install
cp .env.example .env.local   # then fill in VITE_GOOGLE_CLIENT_ID (docs/SETUP-GOOGLE.md)
npm run dev                  # http://localhost:5173
npm test
npm run build
```
Every push to `main` goes live on Vercel once `npm test` and `npm run build` pass. Server settings: [docs/SETUP-GOOGLE.md](docs/SETUP-GOOGLE.md) §6 (stay signed in) and [docs/SETUP-AI.md](docs/SETUP-AI.md).

## Where things are
| Folder | What's in it |
|---|---|
| `src/ui/shell/` | The app frame: `App`, `Workspace` (the main screen) and its helper hooks (`use…`), header search, settings, version label |
| `src/ui/library/` | The left side: notebook tree, page list (three columns), folder cards, tabs, clickable path, move dialog |
| `src/ui/editor/` | Writing: page editor, canvas pages, toolbar, Undo/Redo, tags, pictures |
| `src/ui/panels/` | Panels that open over the page: Ask, AI, sync status, find, bin, history, import, capture, share |
| `src/ui/common/` | Building blocks: menus, right-click menus, dialogs, toasts, loading placeholders |
| `src/ui/styles.css` | All styling; colours are tokens at the top |
| `src/model/` | File formats and pure logic (pages, sidecars, ordering, tree, canvas, pictures, colours), unit-tested |
| `src/store/` | The local database (IndexedDB) and `Repo`, every change the UI can make |
| `src/sync/` | Sync with Drive: `engine.ts` (pull, push, conflict copies), `merge.ts`, `folderDetails.ts` (folder colours/order in `.jnote/folders`) |
| `src/drive/` | The Drive client and first-run folder setup |
| `src/auth/` | Google sign-in |
| `src/search/` | The search index and reading text out of attachments |
| `src/ai/` | Ask and the page AI tools |
| `src/import/onenote/` | Turning a OneNote export into pages |
| `src/capture/`, `src/export/` | Capture links; print and share |
| `api/` | Vercel server functions: Claude proxy and the stay-signed-in flow |
| `tools/` | OneNote exporter (Windows), Gmail capture script, icon maker |
| `src-tauri/` | The Windows desktop app shell |
| `docs/` | Brief, roadmap, setup guides, release checklist |
