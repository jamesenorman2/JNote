# JNote vs OneNote (and UpNote): honest assessment and action list

Written 2026-12-03. "Verified" means checked in tests or a stubbed browser run; **nothing here has yet been run against your real Drive for a week of real use.**

## Verdict
**Not yet a straight replacement for OneNote.** For a typed, searchable, AI-friendly work notebook it is already better in a few ways. It is behind on things you may rely on (handwriting, collaboration, phone apps, clipper) and, most importantly, **it is unproven**: OneNote has had 15 years of sync bug fixes, JNote has had weeks and has never run on your real Drive.

## Where JNote is already better
- Your notes are plain Markdown files in your own Drive. No lock-in; any AI or tool can read them.
- Claude can answer questions over the whole library, with links to the pages it used, and can propose edits you accept or reject.
- Search covers the whole library, including text inside PDFs, Office files and pictures, in a few milliseconds.
- Free-form folders to any depth (Projects, Proposals, Handbook…), pinned and recent pages.
- Page history and restore, bin, print/PDF, read-only share links, offline copy on every device.
- Capture from web, phone and Gmail into Inbox.

## Where OneNote is still better (and what UpNote does well)
| Gap | OneNote | UpNote | Action |
|---|---|---|---|
| Real-world sync proof | Mature | Mature, fast | **A1** |
| Phone/tablet apps | Native | Native | **A4** |
| Handwriting / ink / pen | Yes | No | **A6** |
| Real-time collaboration | Yes | Limited | **A7** |
| Web clipper | Yes | Yes | **A5** |
| Page templates | Yes | Yes | **A8** |
| Password-protected sections | Yes | Yes (lock notes) | **A9** |
| Merge-level conflicts | Merges | Merges | **A3** |
| Backlinks / wiki links `[[page]]` | No | Yes | **A10** |
| Audio recording, math, embedded files printouts | Yes | Partly | **A11** |
| Polish and maturity | High | High | ongoing |

## Actions, in priority order
**A1. Prove it on your real Drive (you + me, first).** Add the Vercel env vars, sign in, use it for a week alongside OneNote, note every glitch. Run the OneNote trial export and the Check-now reconciliation (`docs/MIGRATION.md`). Nothing else matters if this fails.
**A2. Sync speed (done this round; measure it).** One Drive request per plain edit (was up to 4), pages pushed 4 at a time, 0.7 s push delay, 8 s polling while the tab is open, sync on focus. Still to do: show "saved on this device / uploading / saved to Drive" precisely, and measure real edit-to-other-device time.
**A3. Merge conflicts at paragraph level.** Today a page edited on two devices at once produces a "(conflict)" copy. Three-way merge on Markdown blocks would make that rare and invisible.
**A4. Phone use.** The PWA works on phones but a real "add to home screen" test on iOS and Android is outstanding; native apps (Tauri mobile) later.
**A5. Browser clipper extension** (the bookmarklet and share target exist; an extension is smoother).
**A6. Ink on canvas pages** (pen support for Surface/iPad), if you handwrite.
**A7. Live shared pages / collaboration** if you work with others in notes; today sharing is a read-only snapshot link.
**A8. Page templates** (meeting notes, project start).
**A9. Locked pages** (client-side encryption).
**A10. `[[Page links]]` and a backlinks panel.**
**A11. Audio recording, tables polish, math.**
**A12. Windows desktop installer:** CI exists but has never been built; run the GitHub Action and test.

## What would make me say "yes, better than OneNote"
A1 passes (a full week, no lost text, sync never slower than you can notice), the OneNote import verifies cleanly, phone use is comfortable, and A3 means you never see a conflict copy in normal use.
