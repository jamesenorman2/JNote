# JNote — Project Brief

**Status:** Original brief (kept as a record) · **Date:** 3 Dec 2026 · **Owner:** James

> **Reading this later?** This is the plan the app was built from, kept for its reasoning (goals, decisions, risks).
> The app has moved on since: it is now called **Noted.**, the library is one tree of notebooks and folders
> (no section tabs), and folder details live in `.jnote/folders` (section 5 below is up to date on that).
> For how it works today see `README.md` (where things are) and `CLAUDE.md` (how each part works).

JNote is a personal replacement for Microsoft OneNote. It runs in the browser on a PC, phone and tablet, works offline, and keeps every note as a readable Markdown file in Google Drive under `0 - Ai Brain/JNote`. Claude and other tools can therefore read and edit the notes directly. It will replace OneNote in a single, verified move.

---

## 1. Goals

1. **Replace OneNote completely.** Import a large OneNote library (10+ notebooks or 3,000+ pages) once, check that nothing was lost, then stop using OneNote.
2. **Own the data.** Drive is the single source of truth. Notes are plain Markdown plus attachments, so they can be read without JNote.
3. **Stay familiar.** Use OneNote's structure (notebook → section group → section → page → subpage) and its feel, including section tabs and page lists.
4. **Work with AI.** Claude can read and write the notes, both inside JNote and from outside through the Drive connector. JNote picks up changes made outside it.
5. **Work anywhere, even offline.** It runs on a Windows PC, phone and tablet with full offline editing, then syncs when back online.

## 2. Non-goals (for now)

- Real-time co-editing or other people editing notes. Sharing is **view-only**.
- Mac-specific work. It will probably work in a browser but won't be tested.
- Re-syncing from OneNote after the move. The import is **one-off**.
- Pen and handwriting input. This is **later**, but the canvas design must leave room for it.
- A Kanban or task-board view. This could come later.

## 3. Decisions from the 20 questions

| # | Topic | Decision |
|---|---|---|
| 1 | Library size | Large: 10+ notebooks or 3,000+ pages |
| 2 | Source app | OneNote desktop on Windows |
| 3 | Account | Personal Microsoft account |
| 4 | Content | Text, tables and tags; images and screenshots; attached PDFs and Office files. There is very little ink or audio |
| 5 | Migration | One-off move |
| 6 | Page layout | Pages flow top to bottom by default, with an **optional free-form canvas** per page |
| 7 | Structure | Mirror OneNote exactly, including section groups and subpages |
| 8 | Pen input | Nice to have later |
| 9 | Drive location | `0 - Ai Brain/JNote` (the existing folder) |
| 10 | File format | Markdown plus an attachments folder |
| 11 | AI access | AI both reads and writes. JNote must detect changes made outside it |
| 12 | Devices | Windows PC, phone, tablet |
| 13 | Offline | Full offline editing, synced later |
| 14 | Users | Just James, with view-only sharing |
| 15 | Hosting | A web app you can install, plus a packaged Windows desktop app later |
| 16 | Must-haves for v1 | Search and tags; history and recycle bin; capture (email and web) and export (print and PDF) |
| 17 | Extras | Ask my notes (AI); AI tidy and summarise |
| 18 | Deep search | Search all of it, including PDFs, Office files and text inside images (OCR) |
| 19 | Budget | Free hosting. AI uses James's own Claude API key, paid per use |
| 20 | Stack | Claude's choice (see §6) |

## 4. Prior art (researched before writing this brief)

| Project | What it is | What we take from it |
|---|---|---|
| [Openote](https://www.positioniseverything.net/tools/openote/) | Desktop OneNote clone with a canvas and a full notebook hierarchy; claims it can import `.one` files | The UX model for the canvas and hierarchy; ideas for import |
| [rockCityMath/OpenNote](https://github.com/rockCityMath/OpenNote) | Desktop app with movable text boxes, images and tables, and nested pages | Interaction patterns for the canvas |
| [Notepak](https://github.com/clintharris/notepak) | Web app that works offline first and syncs to Google Drive | Design of offline sync against Drive |
| [daily-notes](https://github.com/gmoqa/daily-notes) | Installable web app that saves Markdown to the user's Drive | Proof that Markdown stored in Drive works in an installable web app |
| [alxnbl/onenote-md-exporter](https://github.com/alxnbl/onenote-md-exporter) | Windows tool that exports from OneNote desktop to Markdown, keeping the hierarchy | Reference and fallback for import |
| [onenote-to-obsidian](https://pypi.org/project/onenote-to-obsidian/), [dkw-onenote-exporter](https://awesome.ecosyste.ms/projects/github.com%2Fhellfirehd%2Fdkw-onenote-exporter) | Exporters that use Microsoft's online (Graph) API | Rejected as the main route: at about 400 requests an hour, a large library would take days |

**Conclusion:** no existing project combines a web app, OneNote-style structure, an optional canvas, Markdown in Drive, offline editing and a faithful OneNote import. JNote is worth building. Its riskiest part is the **import**, not the editor.

## 5. How the notes are stored in Drive

Drive is the master copy. Each device keeps a full offline copy.

```
0 - Ai Brain/JNote/
├── Work/                                  ← notebook (folder)
│   ├── Projects/                          ← folder (any depth)
│   │   └── Riverside/                     ← folder
│   │       ├── Kick-off meeting.md        ← page
│   │       ├── Site plan.md               ← canvas page (box positions in its YAML header)
│   │       └── _attachments/              ← pictures and files, one folder per page id
│   │           ├── 01JE5K…/whiteboard.png
│   │           └── 01JE5M…/drawings.pdf
├── Inbox/                                 ← email and web captures arrive here
├── README-for-AI.md                       ← the layout rules, for AI tools that edit the notes
└── .jnote/                                ← app data
    ├── folders/<folder id>.json           ← each folder's colour, page/folder order and indent levels
    ├── trash/                             ← recycle bin (kept until emptied)
    ├── shared/                            ← read-only Google Docs made by Share
    ├── extracted/                         ← cached text from PDFs, Office files and OCR
    └── import-report/                     ← migration reconciliation logs
```

Pictures stay in `_attachments` next to the pages (not in `.jnote`) so the links inside each page are plain relative paths that
any Markdown viewer or AI tool can follow. Older versions kept each folder's details in `_notebook.json` / `_group.json` / `_section.json`
inside the folder; the sync engine moves those into `.jnote/folders` automatically.

**Page file format:** Markdown with a YAML block at the top for page details. The page title lives in the YAML `title`; the body does not repeat it as a heading.

```markdown
---
id: 01JE5K…           # stable ID, so links survive renames
title: Kick-off meeting
created: 2019-04-02T09:14:00Z   # kept from OneNote
modified: 2026-12-03T10:22:00Z
tags: [important, follow-up]
layout: flow          # or: canvas
---
- [ ] Send minutes to client   <!-- OneNote "To Do" tag -->
![whiteboard](_attachments/kick-off-meeting/whiteboard.png)
```

**Rules:**
- Plain Markdown tables (GitHub style) are used where possible. Tables with merged cells, or more than one line in a cell, fall back to HTML inside the Markdown, so nothing is lost.
- OneNote tags become checkboxes (`- [ ]`) for to-dos. Other tags become a marker plus an entry in the page's `tags` list, and an index of tags is built from these.
- Canvas pages always have a readable `.md` text version, so AI and search still work on them. The `.canvas.json` file holds only the layout.
- File names are readable page titles. Pages are identified by `id`, so renaming a file in Drive or by AI doesn't break links.
- If AI creates a new `.md` file in a section folder, JNote adopts it on the next sync. If it has no `id`, one is assigned.

## 6. Architecture

| Layer | Choice | Why |
|---|---|---|
| App | **React + TypeScript + Vite**, as an installable web app (PWA) | One codebase for PC, phone and tablet; it can be installed and works offline |
| Flow editor | **TipTap** (built on ProseMirror) | Mature, supports tables, task lists and images, and converts to and from Markdown |
| Canvas | Custom layer of movable blocks, each block a small TipTap editor. **Excalidraw** (MIT licence) is the candidate for ink later | Matches OneNote's "click anywhere" boxes; avoids canvas libraries with restrictive licences |
| Offline store | **IndexedDB** (via Dexie) holding a full copy of the notes, plus a queue of pending changes | Full offline editing |
| Sync | Google Drive API v3. Drive's change feed picks up edits made outside JNote (AI, the Drive website). Pushes use version checks (etags) | Detects AI edits; avoids silent overwrites |
| Conflicts | Text pages merge line by line where possible. Otherwise a second copy is kept (`Page (conflict 2026-12-03).md`) and the user is told | Never lose an edit |
| Search | On-device full-text index (MiniSearch), plus Drive's own `fullText` search when online, which also reads text in images and PDFs | Fast offline search; free OCR coverage from Drive |
| Text from attachments | pdf.js (PDF), mammoth (Word), SheetJS (Excel), Tesseract.js (OCR of images on the device). Results are cached in `.jnote/extracted/` | "Search all of it" at no cost; each file is processed once |
| Sign-in | Google Identity Services. The Drive permission covers the user's whole Drive (see risks) | The app must see files that AI creates |
| Server | One small **Vercel serverless function** for AI calls. It keeps the Claude key on the server and accepts only James's Google account | Keeps the API key out of the browser; free hosting |
| AI | Claude API with tool use. Claude gets tools to `search_notes`, `read_page` and `write_page`; answers cite the pages they come from | "Ask my notes", tidy and summarise |
| Desktop | **Tauri** wrapper around the same web app (later phase) | Small Windows installer; same code |

## 7. v1 features

**Core**
- Notebook list, section group tree, coloured section tabs, page list with subpage indents. Drag to reorder and move. *(As built: one library tree of notebooks and folders, with optional folder tabs and colours.)*
- Flow editor: headings, lists, checkboxes, tables, images (paste and drop), file attachments, links, code, highlights, and links between pages (`[[Page]]`).
- Optional canvas per page, switched per page.
- Full offline use, with a sync status indicator.

**Must-haves**
- **Search and tags:** search everything, including text in PDFs, Office files and images. Filter by notebook, section and tag. A "Tags summary" view, like OneNote's, lists every tagged item with a link back to its page.
- **History and recycle bin:** page versions come from Drive's version history; the important ones are marked "keep forever". There's a "Page history" view with restore. Deleted pages and sections go to `.jnote/trash` and can be restored.
- **Capture:**
  - *Email:* a Google Apps Script on a Gmail label (e.g. `→JNote`) turns each labelled email into a page in `Inbox/`. It's free and runs on Google's servers.
  - *Web:* a bookmarklet on the PC and a share target on Android. On iPhone and iPad, an iOS Shortcut posts to `Inbox/`.
- **Export:** print a page or section, and export a page or section to PDF.

**Extras**
- **Ask my notes:** a chat panel. Claude searches the notes, reads the relevant pages and answers with links to them.
- **AI tidy and summarise:** on any page, Claude can tidy it, summarise it, pull out action items or suggest tags. The changes are shown as a diff to accept or reject.
- **Daily notes:** one click, or open the app, to get today's page in `Daily/` from a template.

**View-only sharing**
- "Share page or section" creates a read-only PDF or HTML snapshot in Drive and shares it by link. A live read-only web view comes later.

## 8. OneNote import (the critical part)

**Route:** a **custom Windows exporter** that talks directly to OneNote desktop (through its COM interface). It reads each page's full content in OneNote's XML format: text, tables, tags, images, attachments, positions and dates. A converter turns that into the Drive layout in §5. `onenote-md-exporter` is used as a cross-check and fallback.

**Choosing flow or canvas per page:** if a page's text boxes are stacked vertically, it becomes a **flow** page. If boxes sit side by side or are scattered, it becomes a **canvas** page, and its positions are kept.

**Process:**
1. **Back up first.** Export every notebook as `.onepkg` and PDF into `JNote/.jnote/archive/`, as an untouched backup.
2. **Trial run** on one notebook. Compare against OneNote and adjust the converter.
3. **Full run** to a local folder, then upload to Drive. Uploads continue where they stopped if interrupted.
4. **Reconciliation report.** Count notebooks, sections, pages and attachments in OneNote against JNote. List every page that had warnings (unsupported item, fallback table, embedded ink). Stop if any count differs.
5. **Spot-check:** about 30 random pages, plus every page with warnings, viewed side by side with OneNote.
6. **Cut over:** set OneNote to read-only and keep it for 90 days before retiring it.

## 9. Delivery phases

| Phase | Scope | Done when |
|---|---|---|
| **0. Setup** | Repo skeleton, Google Cloud project and sign-in, `JNote` folder created, Vercel project | James can sign in, and the app lists the `JNote` folder |
| **1. Core notebook** (shipped; images and attachments, drag-and-drop and move-between-sections moved to Phase 2/3) | Hierarchy UI, flow editor, Markdown read/write in Drive, offline store and sync, external-change detection | James can create and edit pages on PC and phone, offline too, and edits Claude makes in Drive show up |
| **2. Import** | Windows exporter, converter, upload, reconciliation report | A trial notebook imports with 0 count mismatches |
| **3. Must-haves** (built; see notes below) | Search including attachment text and OCR, tags summary, history, recycle bin, print and PDF | The full library is searchable offline on the phone |
| **4. Full migration** | Run the import on everything, reconcile, spot-check, cut over | OneNote set to read-only |
| **5. Canvas and capture** | Canvas pages, email capture script, web and phone capture, daily notes | Imported canvas pages render with their layout; captures arrive in `Inbox/` |
| **6. AI** | Ask my notes, tidy and summarise, Vercel AI function | Answers cite the correct pages |
| **7. Desktop and sharing** | Tauri Windows app, view-only sharing | Installable `.exe`; share links work |
| Later | Pen and ink on canvas (Excalidraw), Kanban view, live read-only share pages | — |

Phase 4 (full migration) deliberately comes **before** the canvas and AI phases. That way OneNote is replaced as early as possible; canvas pages show as their readable text version until Phase 5.

## 10. Costs

| Item | Cost |
|---|---|
| Hosting (Vercel Hobby), Google Cloud project, Drive API, Apps Script | £0 |
| Drive storage | Within James's existing Drive quota |
| OCR | £0: Tesseract.js on the device, plus Drive's built-in OCR |
| Claude API | Paid per use on James's key. Everyday use is expected to cost a few pounds a month at most. The app shows usage |

## 11. Risks and open points

1. **Drive permission level.** The app needs access to the **whole Drive**, so that it sees files Claude creates (the narrower "files this app created" permission can't see them). Google classes this as a "restricted" permission. For a personal app this is fine: the app stays **unverified** in "Testing" mode, with James as its only test user, and James clicks through a one-time "unverified app" warning. The web app uses short-lived sign-ins, so Testing mode is enough. The desktop app (Phase 7) will need the project switched to "In production", otherwise its sign-ins expire every 7 days.
2. **Import fidelity.** OneNote features that Markdown can't hold (embedded ink, audio, math, scattered free-form layouts) are kept as images, attachments or canvas pages. The reconciliation report must show them.
3. **Phone storage.** iOS can clear stored data for web apps used in Safari that aren't installed to the home screen. JNote must be **installed to the home screen** on iPhone and iPad, and the app will ask for persistent storage.
4. **First sync.** The first sync of thousands of pages to a new device may take several minutes. This needs a progress bar, and text should download before images.
5. **AI editing while JNote is open.** This is handled by the change feed and conflict copies (§6). Claude should be told, via a note in the `JNote` folder (`README-for-AI.md`), how to edit pages safely.
6. **Name.** The Drive folder is `0 - Ai Brain`. The original request said `1-Ai Brain`; this brief uses the existing `0 - Ai Brain` as agreed.

## 12. Next steps

1. James reviews this brief and confirms or changes it.
2. Phase 0: Claude scaffolds the repo, and James creates the Google Cloud project with step-by-step guidance (about 15 minutes).
3. Phase 2 can start alongside Phase 1, because the importer runs on its own on James's Windows PC.


## Phase 3 notes (as built)
- Attachment text is read on the device for files it holds (imported or opened here); results are cached locally, not yet in `.jnote/extracted/`. Online, Drive's own full-text search covers PDFs and images for everything else.
- OCR (English) uses Tesseract.js, which downloads its engine on first use, so it runs only online. Old binary Office files (.doc, .xls, .ppt) are not read.
- Deleted items go to `.jnote/trash`; "Remove" there sends the item to Drive's own bin (30 days). Items never synced are simply deleted.
- Page history relies on Drive's revisions, which Drive prunes after about 30 days unless a version is kept forever.
- PDF export is the browser's print dialog ("Save as PDF").

## Phase 4 notes (as built)
Tooling for the migration is built (backup switch, rate-limit retry, reconciliation check, spot-check screen, `docs/MIGRATION.md`). The migration itself still has to be run by James on the real library: export on the Windows PC, import, check, spot-check, cut over. The converter has only been exercised on test data, so the trial notebook comes first.

## Phase 5 notes (as built)
- **Canvas storage differs from §5:** there is no `.canvas.json` file. A canvas page's text boxes are in the `.md` body separated by `<!-- block -->`, and their positions are in the header as `canvas: [[x, y, w, h], …]`. This keeps the page one file, so renames, moves, history, trash and sync need no special cases, and AI tools can still read and edit the text.
- Canvas boxes hold text, tables, lists and pictures; pictures inside a box are inline in that box (no free-floating images). Ink is not supported. On narrow screens a canvas page is shown as a stack of boxes.
- Capture all arrives in `Inbox/`: web (bookmarklet, Android share sheet, iOS Shortcut via the same `/capture` link) and email (Gmail Apps Script, labelled threads, attachments saved beside the page). Pages are filed with the new Move button.
- Daily notes: the Today button creates `Daily/YYYY/MM/YYYY-MM-DD.md` from a small template.

## Phase 6 notes (as built)
- **One server function, `api/claude.ts`:** a proxy to the Claude Messages API. It accepts only a Google token belonging to `ALLOWED_EMAIL` (checked by asking Drive who the token belongs to, so no extra Google permission is needed), picks the model itself (`CLAUDE_MODEL`, default `claude-opus-5-5`), caps request size and `max_tokens`, and allows only plain custom tools. It fails closed when the variables are missing. Setup: `docs/SETUP-AI.md`.
- **The agent loop runs in the browser** against the local database (`src/ai/agent.ts`), so it works on unsynced pages and the server holds no notes. Tools: `search_notes` (the same MiniSearch index as Find, including attachment text), `read_page`, `list_sections`, `propose_edit`, `propose_new_page`.
- **Citations are checked:** Claude cites pages as `[title](jnote:<page id>)`. Only pages the tools actually returned in that conversation become links; any other citation is shown as plain text.
- **AI never writes by itself.** Edits and new pages are proposals shown as a before/after diff; Accept writes them as ordinary edits (so Drive history can undo them). An edit is refused if the page changed after it was proposed.
- **Page AI (AI button in the page bar):** tidy up, summarise (a `## Summary` section at the top), action items (a `## Action items` task list at the bottom), suggest tags. Each shows a diff or tag change to apply or discard. Canvas pages only get tag suggestions.
- Not built: streaming answers (each model call waits for the whole reply, limit 60 s), server-side refusal fallbacks (a refusal is reported as such), embeddings (search is keyword plus Drive full text), and AI on the phone-share Capture flow.

## Phase 7 notes (as built)
- **Desktop:** `src-tauri/` is a Tauri 2 window pointing at the deployed web app, not a bundled copy, so it needs no separate sign-in or sync code. Installer built by the GitHub Action `.github/workflows/desktop.yml` (Windows runner, NSIS `.exe`, unsigned). Not compiled or run in the dev environment (no Windows/GTK there). See `docs/DESKTOP.md`.
- **Sharing:** snapshot to a link-shared Google Doc in `.jnote/shared` (not a PDF or live view: Drive does not render HTML, and Docs conversion keeps tables, lists and pictures). Stop sharing withdraws and bins it. `src/store/share.ts`, `src/export/share.ts`, `src/ui/panels/ShareView.tsx`. Verified against the fake Drive and an HTTP stub, not real Drive.

