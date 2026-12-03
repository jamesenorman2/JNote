# JNote

A personal OneNote replacement: an installable web app (PC, phone, tablet) that stores every note as
Markdown in Google Drive under `0 - Ai Brain/JNote`. See [docs/BRIEF.md](docs/BRIEF.md) for the full brief.

**Status:** Phase 1 (core notebook) shipped. Live at https://jnote-omega.vercel.app

What works: notebooks → section groups → sections → pages with subpages; a Markdown editor (headings, lists,
to-dos, tables, links, code, quotes); every page saved as Markdown in Drive; full offline use with a local copy
and automatic sync; edits made in Drive (e.g. by Claude) appear in the app; conflict copies instead of lost edits.

Not yet (see docs/BRIEF.md for the phase it belongs to): images and file attachments in pages, drag-and-drop
(use the ↑ ↓ ⇥ ⇤ buttons), moving pages between sections, canvas pages, `[[page links]]`, search, tags view,
history, in-app recycle bin (deleted items go to the Drive bin), the OneNote import, AI features.

## Develop
```bash
npm install
cp .env.example .env.local   # then fill in VITE_GOOGLE_CLIENT_ID (docs/SETUP-GOOGLE.md)
npm run dev                  # http://localhost:5173
npm test
npm run build
```

## Layout
- `src/auth/google.ts`: Google sign-in (Google Identity Services, token model, full Drive scope)
- `src/drive/client.ts`: minimal Drive v3 client
- `src/drive/bootstrap.ts`: finds or creates `0 - Ai Brain/JNote` and its standard subfolders
- `src/model/`: page and sidecar file formats, page ordering, tree and navigation logic (pure, unit-tested)
- `src/store/`: local database (IndexedDB via Dexie) and `Repo`, the operations the UI performs
- `src/sync/engine.ts`: pull (Drive changes feed) and push (local changes), conflict copies, background download
- `src/ui/`: React UI (`Workspace`, `PageEditor`, `Toolbar`)
- `src/test/fakeDrive.ts`: in-memory Drive used by the sync tests
- `docs/`: brief and setup guides

## Importing from OneNote
See `docs/IMPORT-ONENOTE.md`.
