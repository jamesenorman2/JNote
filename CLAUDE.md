# JNote: working notes for Claude

- Brief: `docs/BRIEF.md` (scope, storage layout, phases). Google setup: `docs/SETUP-GOOGLE.md`.
- Stack: React + TypeScript + Vite installable web app; Drive v3 via `src/drive/client.ts`.
- Drive location: `My Drive/0 - Ai Brain/JNote` (configurable via `VITE_JNOTE_*` env vars).

## Workflow (agreed with James)
- Single branch: **`main` only**. No feature branches.
- **When `npm test` and `npm run build` pass, commit to `main` and push without asking.**
  `main` is the Vercel production branch (https://jnote-omega.vercel.app).
- Never push to `main` with failing tests or build.

## Architecture notes
- Drive is the master copy; the browser keeps a full copy in IndexedDB (`src/store/db.ts`) and works offline.
- Local edits set `dirty` on a node; `SyncEngine.sync()` = pull (changes feed) then push, serialised on one queue.
- New items get a temporary `local-…` id; after the first push it is swapped for the Drive id (`JNoteDB.replaceId`).
  UI code must therefore resolve ids through `db.currentId()` (Repo does) and key React on the page's permanent
  `meta.id`, never on the node id.
- A page edited both locally and in Drive keeps Drive's version and saves ours as "<title> (conflict YYYY-MM-DD)".
- Sync tests use `FakeDrive`; the real Drive client (`src/drive/client.ts`) is only exercised by hand.

## Attachments and OneNote import
- Attachments live at `<section>/_attachments/<page meta id>/<file>`, are cached in the IndexedDB `blobs` table and uploaded by `SyncEngine.pushBlobs()`.
- OneNote import: `tools/onenote-export/Export-OneNote.ps1` (Windows, COM) writes a dump folder; `src/import/onenote/` converts it
  (`hierarchy.ts`, `inline.ts`, `page.ts`, `apply.ts`) into local DB records that sync normally; UI in `src/ui/ImportView.tsx`.
  Imported pages carry `onenote_id` (re-runs skip them). The XML handling is written from OneNote's documented schema and is
  not yet validated on real data. See `docs/IMPORT-ONENOTE.md`.

## Phase 3 features (search, bin, history, print)
- Search: `src/search/` (MiniSearch over page title/body/tags/attachment text, built in memory when the Find panel opens);
  attachment text is read on-device by `indexer.ts`/`extract.ts` (text, PDF via pdf.js, docx/xlsx/pptx via fflate, images via
  Tesseract OCR) into the Dexie `extracted` table; online, `remote.ts` also asks Drive's `fullText` search.
- Bin: deleting moves the Drive file into `.jnote/trash` (appProperties record origin); `SyncEngine` ignores the root `.jnote`
  folder entirely; `src/store/bin.ts` lists/restores/purges (purge = Drive's own bin).
- History: `src/store/history.ts` uses Drive revisions (list, preview, restore as a new edit, keepForever).
- Print: `src/export/print.ts` renders pages to a `#print-root` layer and calls `window.print()` (PDF via the print dialog).

## Phase 4 (migration support)
- `src/import/onenote/verify.ts`: reconciles an export against the local DB and Drive (counts, word coverage, attachments,
  levels, sync state); `ImportView` has "Check now" and the spot-check screen. Checklist: `docs/MIGRATION.md`.
- `DriveClient.send()` retries 429/5xx and rate-limit 403s with backoff (`src/drive/retry.test.ts`).
- Exporter `-Backup` writes `.onepkg` + PDF per notebook.

## Commands
- `npm run dev` / `npm test` / `npm run build`
