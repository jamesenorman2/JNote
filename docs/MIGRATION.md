# Full migration from OneNote (Phase 4)

Do these in order. Nothing here changes OneNote.

## 1. Back up (once)
```powershell
.\tools\onenote-export\Export-OneNote.ps1 -OutDir D:\onenote-dump -Backup
```
`-Backup` also saves each notebook as `.onepkg` (re-openable in OneNote) and PDF in `D:\onenote-dump\backup\`.
Copy that `backup` folder into `My Drive/0 - Ai Brain/JNote/.jnote/archive/` (drag it into Drive in the browser, or use
Drive for desktop). Keep it for good. If a notebook is too big for PDF, the failure is written to `export-log.txt`; the `.onepkg` is the one that matters.

## 2. Trial notebook
Already done in Phase 2? If not: export one small notebook, import it, run **Import > Check now**, fix anything, send me the
export and report if the converter needs changes. Do not carry on until the check is clean.

## 3. Full export
Export every notebook (omit `-Notebook`). Check `export-log.txt` is empty or understood. Re-run the script to retry failures
(finished pages are skipped).

## 4. Full import
JNote > **Import** > choose the export folder > tick all notebooks > Import. Keep the tab open. Pages are written to this device
first, then uploaded to Drive; the badge shows how many items are still waiting. Large uploads slow themselves down when
Google rate-limits, so expect them to take a while. If the tab is closed, re-open JNote and sign in: uploading resumes.
Re-running the import skips pages already imported.

## 5. Reconcile
Choose the export folder again (still in the Import screen) and press **Check now**. It compares the export with JNote and Drive:
- page counts (expected / imported / missing / not in the export),
- every page's words against the original (flags pages that lost text),
- picture and file counts, sub-page levels, section order,
- what has not reached Drive yet, and each section's page-file count in Drive itself.

It says **Ready to cut over** only when all of these agree. Anything else lists what to fix: re-run the export for missing
pages, wait for the sync to finish, then check again.

## 6. Spot-check
The same screen lists the flagged pages and about 30 random others. Open each beside OneNote (the left box shows OneNote's text,
the right box the Markdown), mark **Looks right** or **Problem**, then **Save check report**. It is downloaded and copied to
`.jnote/import-report/` in Drive. Things to eyeball in OneNote itself, because the check cannot see them: table layout, colours,
handwriting (not converted), and page-to-page links (still point into OneNote).

## 7. Cut over
1. Make a final export and check if you edited OneNote since the first one (re-import skips existing pages; new pages arrive).
2. Stop editing in OneNote: close the notebooks in OneNote desktop and use JNote only. Leave the notebooks in OneDrive untouched.
3. Keep OneNote and the `.onepkg` backup for 90 days, then retire them.

I do not know a reliable one-click "read-only" switch for a OneNote notebook, so the safe approach above is to stop using it
and leave it unchanged rather than rely on a setting.
