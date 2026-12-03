import { useRef, useState } from 'react';
import type { Session, Workspace } from '../auth/session';
import { dumpFromFiles, previewDump, reportMarkdown, runImport, type DumpSource, type ImportProgress, type ImportReport } from '../import/onenote/apply';

type Preview = Awaited<ReturnType<typeof previewDump>>['notebooks'];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Import a folder made by tools/onenote-export/Export-OneNote.ps1. */
export function ImportView({ ws, session, onClose }: { ws: Workspace; session: Session; onClose: () => void }) {
  const [src, setSrc] = useState<DumpSource>();
  const [preview, setPreview] = useState<Preview>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<ImportProgress>();
  const [report, setReport] = useState<ImportReport>();
  const abort = useRef<AbortController | undefined>(undefined);
  const running = !!progress && !report;

  async function choose(files: FileList | null) {
    if (!files?.length) return;
    setError(undefined);
    setReport(undefined);
    try {
      const s = dumpFromFiles(Array.from(files));
      const p = await previewDump(s);
      setSrc(s);
      setPreview(p.notebooks);
      setPicked(new Set(p.notebooks.map((n) => n.name)));
    } catch (e) {
      setSrc(undefined);
      setPreview(undefined);
      setError((e as Error).message);
    }
  }

  async function start() {
    if (!src) return;
    abort.current = new AbortController();
    setProgress({ done: 0, total: 0, current: 'Starting…' });
    try {
      const r = await runImport(ws.db, ws.attachments, src, {
        rootId: ws.rootId,
        only: [...picked],
        onProgress: setProgress,
        signal: abort.current.signal,
        onChange: () => ws.engine.schedulePush(),
      });
      setReport(r);
      ws.engine.schedulePush();
      // Keep a copy of the report in Drive too (best effort; the download below always works).
      void saveReportToDrive(r);
    } catch (e) {
      setError((e as Error).message);
      setProgress(undefined);
    }
  }

  async function saveReportToDrive(r: ImportReport) {
    try {
      const dot = await session.drive.findFolder(ws.rootId, '.jnote');
      const dir = dot && (await session.drive.findFolder(dot.id, 'import-report'));
      if (dir) await session.drive.createTextFile(dir.id, `onenote-import-${r.startedAt.replace(/[:.]/g, '-')}.md`, reportMarkdown(r));
    } catch {
      /* offline or no folder: the user still has the download */
    }
  }

  const failed = report?.pages.filter((p) => p.status === 'failed' || p.status === 'not-exported').length ?? 0;

  return (
    <div className="import">
      <header className="import-head">
        <h2>Import from OneNote</h2>
        <button className="ghost" onClick={onClose} disabled={running}>Close</button>
      </header>
      <ol className="muted">
        <li>On your Windows PC, run <code>Export-OneNote.ps1</code> (see <code>docs/IMPORT-ONENOTE.md</code>).</li>
        <li>Choose the export folder it created.</li>
        <li>Pick the notebooks and import. Your notes sync to Drive in the background.</li>
      </ol>
      <label className="filebtn">
        Choose export folder…
        <input type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as object)} onChange={(e) => void choose(e.target.files)} disabled={running} />
      </label>
      {error && <p className="error">{error}</p>}

      {preview && !progress && (
        <>
          <p>Found in the export:</p>
          <ul className="plain">
            {preview.map((n) => (
              <li key={n.name}>
                <label>
                  <input
                    type="checkbox"
                    checked={picked.has(n.name)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(n.name);
                      else next.delete(n.name);
                      setPicked(next);
                    }}
                  />{' '}
                  <strong>{n.name}</strong> — {n.sections} sections, {n.pages} pages
                </label>
              </li>
            ))}
          </ul>
          <button onClick={() => void start()} disabled={picked.size === 0}>Import {picked.size} notebook(s)</button>
          <p className="muted">Running it again later is safe: pages already imported are skipped.</p>
        </>
      )}

      {running && progress && (
        <div role="status">
          <progress value={progress.done} max={progress.total || 1} />
          <p>{progress.done} / {progress.total} pages</p>
          <p className="muted">{progress.current}</p>
          <button className="ghost" onClick={() => abort.current?.abort()}>Stop</button>
        </div>
      )}

      {report && (
        <div role="status">
          <h3>{failed ? 'Imported, with some problems' : 'Import finished'}</h3>
          <pre className="report">{reportMarkdown(report).split('\n').slice(0, 14).join('\n')}</pre>
          <button onClick={() => download('onenote-import-report.md', reportMarkdown(report))}>Download full report</button>{' '}
          <button className="ghost" onClick={onClose}>Done</button>
        </div>
      )}
    </div>
  );
}
