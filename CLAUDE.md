# JNote: working notes for Claude

- Brief: `docs/BRIEF.md` (scope, storage layout, phases). Google setup: `docs/SETUP-GOOGLE.md`.
- Stack: React + TypeScript + Vite installable web app; Drive v3 via `src/drive/client.ts`.
- UI code is grouped in `src/ui/{shell,library,editor,panels,common}/` (see the table in README.md); `src/ui/styles.css` stays at the top. Put new UI files in the matching folder.
- `Workspace.tsx` keeps state and layout; side jobs are hooks beside it: `useSyncGuards` (preload, unsaved-changes warning, tap-to-retry sign-in), `useBackButton`,
  `useBackgroundIndexing` (shell/), `usePageStepping` (editor/); Pinned/Recent/smart lists are `library/QuickLists.tsx`. Add new side jobs as hooks, not inline effects.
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
  (`hierarchy.ts`, `inline.ts`, `page.ts`, `apply.ts`) into local DB records that sync normally; UI in `src/ui/panels/ImportView.tsx`.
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

## Phase 5 (canvas, capture, move)
- Canvas pages: body = text boxes separated by `<!-- block -->`; header `canvas: [[x,y,w,h],…]` (same order). Model in
  `src/model/canvas.ts`, UI in `src/ui/editor/CanvasPage.tsx`, switch with `Repo.setPageLayout`. No separate `.canvas.json` file
  (deliberate: positions then travel with renames, moves, history and sync). OneNote canvas pages import this way.
- Capture: `src/capture/clip.ts` + `CaptureView` handle `/capture?title=&url=&text=` (bookmarklet, PWA share target in the manifest,
  iOS Shortcut) and write a page into `Inbox/` (waits for the first sync so it never creates a second Inbox).
  `tools/capture/gmail-to-jnote.gs` is the Gmail Apps Script (tested with fakes in `tools/capture/gmail.test.ts`); UI help: `CaptureHelp`.
- Inbox is an ordinary top-level folder; if deleted, app captures (`Repo.inboxId`) and the Gmail script both recreate it. There are no dated/daily pages (removed on request); an old `Daily` folder in Drive is just another folder.
- `Repo.movePage` + engine: Drive move plus the page's `_attachments/<id>` folder follows. `Workspace.openPage` reads fresh DB data
  (the on-screen index can be stale right after a create/move).
- `README-for-AI.md` in Drive is versioned (`<!-- jnote-readme: N -->`) and refreshed by `ensureJNoteRoot` when out of date.

## Commands
- `npm run dev` / `npm test` / `npm run build`

## Phase 6 (AI)
- `api/claude.ts` (+ `api/_proxy.ts`, tested in `api/proxy.test.ts`): Vercel function, a locked-down proxy to Anthropic via `@anthropic-ai/sdk`.
  Env vars (set by James in Vercel, never in chat or in the repo): `ANTHROPIC_API_KEY`, `ALLOWED_EMAIL`, optional `CLAUDE_MODEL`. See `docs/SETUP-AI.md`.
  The browser sends its Google token; the function verifies it via Drive `about` and matches the email. The model is chosen server-side.
- `src/ai/`: `notes.ts` (`LocalNotes`: search/read/sections over a DB snapshot, ids are the page's permanent `meta.id`), `agent.ts` (tools, `askNotes` loop,
  `parseAnswer` only links pages Claude actually saw), `transform.ts` (tidy/summary/actions/tags), `diff.ts`, `apply.ts` (accepts a proposal; refuses if the page changed), `claude.ts` (`makeSend`).
- Keep the assistant's reply content verbatim when continuing a conversation (thinking blocks must be passed back unchanged); send all tool results in one user message.
  No `temperature`/`top_p`, no forced `tool_choice`, no `budget_tokens` for these models.
- AI only proposes; UI is `src/ui/panels/AskView.tsx` (stays mounted when closed so the chat survives) and `src/ui/panels/AiPageView.tsx`, both showing `DiffView`.
- The function and Claude are only exercised with fakes in tests and a stubbed `/api/claude` in the browser check; the first real call is still to be done by hand.

## Phase 7 (desktop, sharing)
- `src-tauri/` Tauri 2 shell loading `https://jnote-omega.vercel.app`; CI builds the Windows installer (`.github/workflows/desktop.yml`). Cannot be built in the Linux dev container. Details: `docs/DESKTOP.md`.
- Sharing: `Share` (`src/store/share.ts`) creates a Google Doc (`DriveApi.createConvertedDoc`) in `.jnote/shared` and `shareWithLink`; `stop` = `stopSharing` + trash. HTML built by `src/export/share.ts` (images inlined, internal links stripped).
- Real Drive and the real desktop build are still untested by hand.

## UX pass (after phase 7)
- Header: Search, Ask + a labelled **More** menu (`src/ui/common/Menu.tsx`); phone header stays on one row and menus become full-width sheets.
- Page actions live in a bar above the editor (AI, Share, Page menu); folder actions are in the library's right-click / ⋯ menu. No icon-only or coloured-emoji controls (labelled text buttons); the one exception is the "⋯" actions button on folder rows in the library.
- New pages focus and select the title; empty notebook/section states have a primary button; the first real notebook opens by default (not Inbox).
- No native `prompt()`/`confirm()`/`alert()`: use `dialogs.ask/confirm/notify` (`src/ui/common/dialogs.ts`, rendered by `DialogHost` in `main.tsx`).
- Drag and drop (desktop mouse): drag a page row to reorder (`Repo.placePage`, `moveTo` in `model/order.ts`), or onto a section tab to move it. The Page menu does the same on touch screens.

## Theme (dark redesign)
- The app is always dark: true OLED black canvas (`--bg #000`) with layered charcoal surfaces. All colours are CSS tokens at the top of `src/ui/styles.css`
  (`--bg` < `--panel` sidebar/header < `--card` menus/dialogs < `--raised` < `--hover`, hairline `--line`, `--fg`, `--muted`, one `--accent`, semantic `--danger/--ok/--warn`). Components use tokens only; never hard-code colours.
- Primary actions are accent-filled, secondary are raised-surface buttons, `ghost` is borderless with a hover tint. Printing stays black on white (`@media print`).
- Undo / Redo: labelled buttons in the page bar (`UndoRedo.tsx`) act on the editor the formatting toolbar shows (`activeEditor.ts`, set by `Toolbar`); the old ↶ ↷ toolbar icons are gone.
- PWA `theme_color` / `background_color` (vite.config.ts) and `<meta name="theme-color">` match the panel/background colours.

## Sign-in persistence
- `GoogleAuth` (token model) keeps the access token in localStorage (`jnote.token`, ~1h) so a refresh doesn't need Google again; cleared on sign-out.
- Once it expires, a new token needs Google's popup, which browsers only allow from a click/key press: `WorkspaceView` retries on the first
  interaction while sync status is `auth`. `getToken()` never opens Google's window without a tap (`navigator.userActivation`): it fails at once so status
  becomes `auth`; and any sign-in request gives up after 90 s (a lost popup in the installed Android app used to hang the sync queue for good).
  A failed/closed sign-in re-arms the tap-to-retry.
- Server sign-in (stays signed in for months): `api/_auth.ts` + `api/auth/{start,callback,token,logout}.ts` do Google's authorization-code flow with
  `access_type=offline`; the refresh token lives AES-GCM-encrypted in an HttpOnly cookie `jn_rt` (path `/api/auth`, rolling 180 days). `GoogleAuth.getToken`
  POSTs `/api/auth/token` first (no tap needed); 401 `{error:'signin'}` = sign in again, 404 = not set up → popup as before (remembered in localStorage `jnote.authServer`).
  `signIn()` then goes to `/api/auth/start` (full page); `App` handles the return `/?signin=ok|cancelled|expired|wrong-account|…`. In server mode a stray tap
  never starts sign-in (only the "Sign in to sync" badge). Needs Vercel env `GOOGLE_CLIENT_SECRET`, `JNOTE_SESSION_SECRET` (James sets them; never in chat/repo),
  the redirect URI `…/api/auth/callback` in Google Cloud and the OAuth app "In production" (Testing = 7-day refresh tokens). Steps: `docs/SETUP-GOOGLE.md` §6. Tests: `api/auth.test.ts`.
- Relative imports inside `api/` must end in `.js` (`'../_auth.js'`): Vercel runs those files with plain Node, which otherwise can't find them (every `/api/auth/*` call
  crashed until this was fixed; tests and the build don't notice). `api/imports.test.ts` checks it.
- If the server sign-in comes back `failed` (e.g. `GOOGLE_CLIENT_SECRET` in Vercel no longer matches Google), the app uses the popup for the next hour (`noteServerFailed`).

## Screen sizes (1080p to 4K)
- Sizes are in `rem`; text is 15px, 16px from 1800px wide, and is **not** scaled further for 1440p/4K (James: "we don't need to make the words bigger"). Don't add `px` sizes for layout or type.
- The editor column is capped at `62rem` and centred (title, toolbar, tag bar, text, Page menu line up). Canvas pages stay full width.
- Canvas box data is stored in 15px baseline pixels; `CanvasPage` multiplies by `useScale()` (root font / 15) to draw and divides drag distances by it. Keep `--zoom` in styles.css in step with the font-size step.
- Layout switches (Flow ⇄ Canvas) flush pending editor text first; they used to lose the last keystrokes.
- Canvas pictures: a box whose text is only `![alt](path)` is a picture box (`pictureOf`, `PictureBlock` in `CanvasPage.tsx`): drag to move, corner to resize
  (proportions kept), Crop = drag edges in. Crop is non-destructive: `Box.crop {l,t,r,b}` fractions, stored as entries 5-8 of the `canvas:` header row.
  Right-click (mouse) or press-and-hold 500 ms (touch) on empty canvas opens Paste here / Text box here / Picture from file here; Ctrl+V on the canvas
  (outside a text box) pastes at the last pointer position. `navigator.clipboard.read()` may be refused: the notice then points to Ctrl+V / file.
- Pictures in normal pages: `PictureView` (`src/ui/editor/pictureView.ts`, plain-DOM ProseMirror node view used by the image extension). Click selects; corner = resize,
  Crop = edge handles, Full width, View. Size and crop are stored in the Markdown image TITLE (`model/picture.ts`): `![a](p "w=320; crop=l,t,r,b")`, other
  title text kept; the file is never changed. Other viewers (print, share, other Markdown apps) show the whole picture at full width.

## Library tree (replaced notebook dropdown + section tabs)
- The left pane is one outline of **every top-level folder** (Projects, Proposals, Handbook, …), each expandable to any depth; any folder holds pages and
  folders. `src/model/nav.ts` (`Nav {open[], folder?, page?}`, `buildOutline`, `pagesBelow`, `resolveNav`) and `src/ui/library/Outline.tsx`; storage is unchanged
  (top-level Drive folder = old "notebook"; new sub-folders are created with role `section`, role is otherwise ignored by the UI).
- "Add page" goes to the folder last clicked, else the folder of the selected page. Page rows: drag to reorder or onto a folder to move it. Folder rows have a "⋯" menu
  (new page/folder, rename, print/share the whole folder incl. sub-folders, delete). Nav persists in localStorage `jnote.nav2`; opening a search result expands its ancestors.
- `PageEditor` is keyed by the page's permanent `meta.id` and reads node+body in ONE live query (two queries once showed the new page's title over the old page's text).
- No dated/daily pages (removed). An old `Daily` folder in Drive is an ordinary folder.

## Search (fast, whole library)
- `src/search/service.ts` `SearchService` lives on the Workspace (`ws.search`): built once in the background in slices (not when Find opens), updated page-by-page through Dexie hooks
  (signature diff per page), saved as a MiniSearch snapshot in `kv` (`search-index`) so later launches only re-read what changed. Queries take a few ms; Find (`FindView`) just reads it.
- Indexed per page: title, folder path, tags, body, text read from attachments. Folder filter matches any ancestor (`SearchDoc.folderIds`).
- `src/search/prefetch.ts`: once per launch (after sync settles, online) downloads documents (PDF/Office/text, not pictures) that pages link to and haven't been opened on this
  device; `indexer.ts` then reads their text. Files Drive doesn't have are retried after a day.

## Sync speed
- A plain page edit (same folder and name; `remoteParentId`/`remoteName` match) is ONE Drive request (`updateTextFile`); `sync()` pulls first so conflicts are caught there.
  Moves/renames/older records still check with `getFile` first. Dirty pages push in a pool of 4. Push debounce 700 ms, poll every 8 s while visible, sync on focus/online,
  and triggers coalesce into one waiting cycle (`SyncEngine.waiting`).

## UpNote-style sidebar
- Pinned and Recent headings fold their lists (state in localStorage `jnote.quickFolded`, count shown when folded).
- Library pane: **Pinned** (`pinned: true` in page front matter, `Repo.setPagePinned`, Page menu "Pin to top"), **Recent** (last pages opened on this device, localStorage `jnote.recent`),
  then the library tree with Collapse all / Expand all; top-level notebooks are styled bolder (`.folder-row.top`). Alt+N = new page (Ctrl+N is the browser's), Ctrl+K = search.
- Roadmap and OneNote/UpNote comparison: `docs/ROADMAP.md`.

## Vocabulary (UI)
- **Notebook** = top-level folder (book icon, bold, accent), **Folder** = anything inside (folder icon), **Page** (document icon). Folder rows show a page count. Buttons: "＋ Add page", "＋ Notebook".
  Storage unchanged; this is wording and icons only (`Outline.tsx`, `NotebookIcon/FolderIcon/PageIcon`).

## Premium UI pass 1 (James chose: pure black, two passes, sidebar open by default)
- Library sidebar collapses (header "Hide/Show library" button or Ctrl+\\, `jnote.side`) and is drag-resizable (`.resizer`, `jnote.sideW`, double-click resets); phones keep pane switching.
- Pictures: framed (`.prose img`), hover ring; click SELECTS (resize/crop, see below), the View button or double-click opens `.lightbox` (Esc closes); dragging files over a page shows the `.dropzone` "Drop to attach" overlay (PageEditor).
- All controls ease between states (`--ease`), buttons press-scale, `prefers-reduced-motion` respected. Pass 2 (planned): OneNote import redesign as a stepper with skeletons, progress and success/error cards.

## Page surface and Back button
- The whole editor area is the writing surface (`.prose` fills the pane; click anywhere and type). Formatting toolbar + Flow⇄Canvas live in a quiet `.bottombar` (canvas pages too).
- Back/Forward: `Workspace` pushes a history entry per page opened (`{jn:1,page:<meta id>}`) and one per open panel (`ov:1`); popstate restores the page or closes the panel.
  Blank renders (page briefly not found while data reloads) must never be recorded (this once truncated forward history).

## Right-click, palette, toasts (keep it simple)
- No "Add page" button. The library header is "Notebooks ＋" (new notebook). Right-click (or the ⋯ button) on a notebook/folder: New page, New folder, Rename, Delete; on a page: Pin, Rename, Move to…, Delete;
  on empty sidebar space: New notebook, Collapse all, Expand all. One `menuFor(node)` in `Workspace` feeds both; `ContextMenu.tsx` renders it. Alt+N still makes a page in the current folder.
- Ctrl+K = `CommandPalette` (type to jump to a page, `>` for commands); advanced search/tags/to-dos are commands. Esc closes any full-screen panel; Back closes it too.
- `toasts` (`src/ui/common/toasts.ts`, `ToastHost`) are non-blocking messages; `useAction` ignores double clicks on async buttons. Not yet applied everywhere.

## Icons and merging
- App icon: made by `npm run icons` (`tools/make-icons.mjs`, sharp) into `public/icons/app-v3-*` and `src-tauri/icons/*` (incl. `icon.ico`). Style matches James's other apps
  (Do It / Task-Bubbles, People): plain pure-black square, ONE thick (stroke 30 on 512) rounded pure-white line glyph: a pencil over a line. Bump `V` for a new icon so phones refresh.
  `AppMark` (`src/ui/shell/AppMark.tsx`) draws the same glyph next to the name. In-app icons are white/grey (accent blue is for focus/selection only).
- Simultaneous edits: `src/sync/merge.ts` `merge3(base, ours, theirs)` (line-based; null when the same lines clash). The engine keeps `BodyRec.base` (Drive's last text) and `tryMerge` combines
  changes to different parts; only clashing lines produce a "(conflict)" copy.
- Merges also combine page details (front matter) three-way via `mergeMeta` against `BodyRec.baseMeta`: a rename/pin/move/tag change made only on the
  other device is kept (tags as a set). Layout/canvas changed on both sides, or canvas boxes not matching the merged text, gives a conflict copy instead.
- Overwrite check: a plain edit is one upload with no precondition (Drive v3 has none). If Drive's version jumps by more than one upload normally does
  (learned once in kv `uploadVersionStep`), `checkOverwrite` reads the previous revision; if another device's save was overwritten it is merged back in,
  or kept as a "(conflict …)" page holding THEIR text. Tests use `FakeDrive.beforeCall` to slip a save in just before our upload.

## Inline naming (no popups for notebooks/folders)
- New notebook / new folder add an empty row in the tree with a focused text box (`NameInput` in `Outline.tsx`; Enter or click-away saves, Esc cancels); folder rename is inline too.
  State is `draft` / `renamingId` in `Workspace`. Page rename = focus the page title. `dialogs` is still used for confirms (delete) and notices.

## Version label and picture fidelity
- `Version.tsx` shows `v<package version> · <git sha>` next to the JNote name in the workspace header (`<Version inline />`; the search box took the top centre) and at the top centre on the other screens (`__APP_VERSION__`/`__APP_BUILT__` come from `vite.config.ts`; Vercel supplies the sha). Bump `package.json` version for releases.
- OneNote pictures are never re-encoded: exporter writes OneNote's raw bytes, importer stores the same Blob, upload sends it unchanged (test: `apply.test.ts` "picture quality").
  Not preserved: on-screen size/crop/rotation set in OneNote, OneNote's own picture OCR text, EMF/WMF pictures show as attached files (browsers cannot display them), ink.

## Header Search and Ask are dropdowns, not pages
- Search is a real, always-visible box in the centre of the header (`SearchBox.tsx`; Ctrl+K or "/" focuses it). Results appear as you type, from the
  whole-library index: folders/notebooks by name, then pages (title, path, two-line snippet, matched words highlighted), `>` for commands. AND match first,
  OR fallback when nothing matches every word (`SearchIndex.search`, `Hit.terms`). Shows "Indexing N of M pages…" until the index is ready.
  Browser check: dev mode's StrictMode stops the engine/search services (cleanup runs once), so check against a production build (`vite build` + `vite preview`).
- Ask (`AskView` inside `.drop-panel`) is a small panel in the same spot: question box on top, the conversation grows below it; stays mounted when closed so the chat survives.
  Opening one closes the other; Esc / clicking outside closes. Neither dims or covers the page. Tags/to-dos/advanced search (`FindView`) is still a full panel via the palette commands.

## "Add new page" row
- Every expanded notebook/folder shows "＋ Add new page" as its LAST child row, under its pages (James asked; sub-folders come first, then pages, then this row),
  EXCEPT a folder holding only sub-folders (no pages): no add row there, and its empty-state has no "Add page" button (an empty folder keeps both). `.add-row` in `Outline.tsx`, placed by walking the flat rows with a stack of open folders; it creates the page in that folder.

## Promote / Demote folders
- Folder menu (right-click / ⋯): **Promote** = move up a level (disabled for notebooks), **Demote** = nest inside the folder shown just above it.
  `Repo.moveFolder/promoteFolder/demoteFolder/previousSibling`; `SyncEngine.pushFolders` moves dirty folders in Drive (`getFile` → `move` → `rename`); children travel with the folder.
- Inline name boxes only select-all on mouse devices; on touch the cursor starts at the end (a fully selected box swallowed taps, so the cursor couldn't be placed).

## Robustness pass (James: "make it feel less flimsy")
- One sync badge (`SyncBadge` in `src/ui/panels/SyncPanel.tsx`, wording from `syncSummary`: Saved / Saving N… / Offline · N waiting / Sign in to sync / Needs attention). Clicking it opens
  `SyncPanel` (last synced, waiting list, conflict copies, last problem with technical details, recent activity, Sync now). Engine keeps `status.lastError` and `status.log` (30 entries, `record()`).
- `friendlyError` (`src/model/friendly.ts`) turns errors into one plain sentence that says whether anything was lost; use it for every message shown to the user (never `err.message`).
- Delete and move show a toast with **Undo** instead of a confirm (only deleting a whole notebook still asks). `Repo.deleteNode` returns an `Undo`; if the deletion already reached Drive,
  Workspace restores the item from the Bin by its Drive id. `movePageTo` in Workspace undoes by moving back.
- `ErrorBoundary` around `App` (crash screen with Reload); `unhandledrejection` shows a toast (network failures excluded). `Skeleton` placeholders for loading pages/lists/startup.
- PWA updates use `registerType: 'prompt'`: a "new version is ready · Reload" toast, checked hourly; the app never reloads itself mid-typing.
- Global `button.primary` style (accent fill); panels/menus/dialogs animate in (`rise`/`drop`). `public/privacy.html` (also `/privacy`, excluded from the SW fallback) for Google's Branding page.
- Real-device checks before releases: `docs/RELEASE-CHECKLIST.md`.

## Name: "Noted." (was JNote)
- Display name is **Noted.** (capital N, full stop part of the name). One constant: `APP_NAME` in `src/brand.ts`; also `vite.config.ts` manifest, `index.html` <title>, `public/privacy.html`,
  `src-tauri/tauri.conf.json` (window title "Noted.", productName "Noted" without the stop for installer file names; identifier unchanged).
- Deliberately NOT renamed (would break existing data): the repo/package name, the Drive folder `0 - Ai Brain/JNote`, `README-for-AI.md`, localStorage/IndexedDB keys (`jnote.*`, `jnote-<root>`),
  the `.jnote` folder, cookie `jn_rt`, env vars `VITE_JNOTE_*`/`JNOTE_SESSION_SECRET`, the Gmail label `JNote`, and the Vercel address.
- Write UI sentences so the full stop reads naturally (avoid "Noted.'s" mid-sentence where possible).

## Notebook order, folder tabs, bookmark colours
- Notebooks: alphabetical until reordered; the position is `order` in each notebook's sidecar (syncs via `pushSidecars`). `tree.notebooks()` sorts by it.
  `Repo.placeNotebook` (drag a notebook row onto another, `.folder-row.drop-before/after`) and `Repo.moveNotebook` (menu "Move notebook up/down", for touch).
- `FolderTabs` (`src/ui/library/FolderTabs.tsx`): under the page bar, the open folder (`r.folder`) as OneNote-style tabs: "‹ parent" (not for notebooks), sub-folders, then pages, in library order.
  Clicking a page tab keeps the folder; clicking a folder tab opens it. Right-click / long-press a tab = colour menu.
- Bookmark colours (`src/model/colors.ts`, tokens `--bm-*`): pages `color:` in front matter (`Repo.setPageColor`), folders `color` in their sidecar (`Repo.setFolderColor`); hex values
  (OneNote) shown as-is. Sidebar shows a dot; menus have "Colour…". `MenuItem` supports `swatch`/`checked`.

## Settings (per device) and navigation options
- `src/ui/shell/settings.ts` (`settings.get/set/subscribe`, `useSettings`; localStorage `jnote.settings`, unknown/damaged values fall back to `DEFAULT_SETTINGS`). Panel: More → Settings… (`SettingsPanel.tsx`, switches).
  James asked for these as options: **Folder overview cards** (on), **Folder tabs** (on), **Clickable path** (on), **Previous/next page** (on), **Three columns** (on, James asked), **Smart lists** (on).
- Overview: `FolderOverview.tsx` when a folder is open and no page; cards = sub-folders, then pages (title, `snippetOf`, first picture via `firstImage` + `ws.attachments.get`, max 30 pictures, `shortDate`, colour). Helpers in `src/model/overview.ts`.
- Path: `Crumbs.tsx` "Notebooks › A › B", each part drops down its folders and pages (40 max). Hidden on phones.
- Prev/next: pages of the open page's folder in library order; pagebar buttons (desktop), Alt+↑/↓, phone swipe on `main.editor` (≥90px across, <45px down, <600ms, not on canvas/pictures/inputs or with a text selection).
- Three columns: only from 1000px wide (`useMedia`); `.body.three` grid, `PageList.tsx` middle column (sort: library order / last edited / name, `jnote.listSort`), Outline `foldersOnly`.
- Smart lists in the `.quick` area (foldable like Pinned/Recent): Edited today (`meta.modified` today), Open to-dos (bodies scanned 1.5 s after changes settle, `hasOpenTodo`), Inbox to sort (top-level folder named Inbox). 6 shown, then an "All N…" row.

## Folder details live in `.jnote/folders` (Drive tidy)
- Each folder's sidecar (colour, `order`, `folders`, `pages`, plus `role`) is `.jnote/folders/<folder Drive id>.json` (`META_DIR`, `metaFileName`, `splitRole` in `model/sidecar.ts`),
  so notebook folders in Drive hold only pages, sub-folders and `_attachments`, and details survive renames/moves/Bin restores. `SyncEngine.metaDirId()` finds/creates it (kv `metaDirId`).
- Migration: old in-folder `_notebook/_group/_section.json` ("legacy") are read, copied to `.jnote/folders` on the next push, then trashed (`NodeRec.legacySidecarId`, `sidecarHome: 'meta'`).
  Once a folder is `meta`, a legacy file (an older app version) is only removed, never applied. Crawls apply `.jnote/folders` before legacy files. `_attachments` deliberately stays next to pages (portable relative links).
- Code: `src/sync/folderDetails.ts` (`FolderDetails`: find/create the dir, apply a downloaded file, push/migrate/trash legacy); `SyncEngine` holds one as `details`.
- Tests: `FakeDrive.sidecarOf(root, folderId)`; engine.test "folder details move to .jnote/folders".

## Tidy up (v0.6)
- More → **Tidy up** (`TidyView`, code in `src/tidy/`): reads a private plan from Drive (`.jnote/tidy-plan.json`, shape in `plan.ts`; never in the repo), shows what it would do, applies it in one
  Dexie transaction with syncing held off (`SyncEngine.exclusive`), and can put it all back (`undoTidy`, kv `tidyUndo`). Without a plan it still finds duplicates and overlaps by comparing note text (`text.ts`).
- It never deletes: originals of combined notes, second copies, empty "Untitled" notes and emptied folders go to a "Before tidy-up" notebook. Combined notes are NEW pages with their own copies of the files.
  Notes with pictures only count as the same when the files' contents match. Folders in the plan's `leave` list are not touched or compared.
- A plan runs once per device; later runs only use its path-based folder rules (for notes imported afterwards).
- Page moves note down their attachment move first (kv `attachmentMoves`, `flushAttachmentMoves`), so files still follow if the connection drops half-way; `_attachments` folders are made one at a time per folder.
- **Strays** (`src/store/strays.ts`): pages whose folder no longer exists under that id (an import that broke off). `reattach` joins up ones whose folder only changed id (every push); the importer no longer counts
  strays or binned pages as "already imported" (that hid 316 notes in December 2026); Tidy up offers to put any left on the device back.

## Links between the tools (v0.7)
- Addresses: `/?p=<page meta.id>` opens a note, `/?q=<words>` searches (`src/links/address.ts`; kept in sessionStorage through sign-in). Page menu "Copy link to this page"; a link to another note inside a note opens it in place.
  The Security Handbook, VDA Tool and Blast Calculator link here with `/?q=` and `/capture`: keep both working.
- **Linked** strip under every note (`LinkedStrip.tsx`, `useLinks.ts`; Settings "Linked"): matching handbook pages, the stored documents behind them, the VDA Tool or Blast Calculator, notes that link here, related notes.
  `src/links/match.ts` does the matching on the device and stays silent unless the match is strong (personal notes must show nothing: test any change against that).
- The list of handbook pages and documents is PRIVATE and this repo is public: it is read from the newest `handbook-links-<date>.json` in Drive `0 - Ai Brain/Security-Handbook`
  (`src/links/handbook.ts`, checked twice a day, kept in kv). It is made by `scripts/build-links.mjs` in the Security-Handbook repo. Tests use invented data only.
