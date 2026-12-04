# Importing from OneNote

One-off migration. Read-only on the OneNote side.

## 1. Export (Windows PC with desktop OneNote)
0. Get the script onto the PC: on GitHub open the JNote repository > Code > Download ZIP, unzip it, and find `tools\onenote-export\Export-OneNote.ps1`.
   This needs the desktop OneNote that comes with Microsoft 365 / Office, not the "OneNote for Windows 10" Store app.
1. Open OneNote desktop and open the notebooks you want (File > Info > Open). Let them finish syncing.
2. Start with one small notebook as a trial.
3. In PowerShell (Windows PowerShell 5.1 is fine):
   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\tools\onenote-export\Export-OneNote.ps1 -Notebook "Small test notebook" -OutDir D:\onenote-dump
   ```
   Omit `-Notebook` to export every open notebook. Large libraries take a while; it can be stopped and re-run
   (finished pages are skipped).
4. Problems are listed in `export-log.txt` inside the output folder.

Folder layout produced (names are OneNote ids with unusual characters replaced by `_`):
```
hierarchy.xml
pages/<page id>.xml
binaries/<page id>/<callback id>
export-log.txt
```

## 2. Import (JNote)
Header > **Import** > choose the export folder > pick notebooks > Import.
Pages and attachments are stored on this device first, then synced to Drive in the background. Keep the tab open
until the sync badge shows everything is up to date.

Re-running is safe: pages already imported (matched by `onenote_id` in their header) are skipped.

## 3. Check the result
For the full migration use **Check now** in the same screen and follow `docs/MIGRATION.md`.


The report (shown at the end, downloadable, and copied to `.jnote/import-report/` in Drive) lists:
- pages expected vs imported vs missing from the export vs failed,
- every page that imported with warnings (dropped formatting, missing pictures, ink, links back into OneNote).

## What is converted
Text with bold/italic/strike/code/links, headings, bullets and numbered lists (nested), to-do tags (checked state kept),
other tags (as a marker and in the page's `tags`), tables, pictures, attached files, sub-pages (levels), section and
notebook colours, created/modified dates.

## Not converted yet
Ink and handwriting, audio/video (kept as files if exported), underline/highlight/super/subscript, tables inside table
cells (flattened), free-form layout (imported as a canvas page: text boxes keep their positions, but pictures inside a box are inline in that box),
links between OneNote pages (kept pointing at OneNote), page history, password-locked sections (skipped).

## Caveat
The converter was written against OneNote's documented XML, not against your data. Expect to iterate after the
trial notebook: send the export (or a few `pages/*.xml`) and the report so the converter can be corrected.
