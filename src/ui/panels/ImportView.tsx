import { friendlyError } from '../../model/friendly';
import { APP_NAME } from '../../brand';
import { useRef, useState } from 'react';
import type { Session, Workspace } from '../../auth/session';
import { originalLines, pickSpotCheck, verifyImport, verifyMarkdown, type PageCheck, type VerifyReport } from '../../import/onenote/verify';
import { dumpFromFiles, previewDump, reportMarkdown, runImport, type DumpSource, type ImportProgress, type ImportReport } from '../../import/onenote/apply';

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
export function ImportView({ ws, session, onClose, onOpen }: { ws: Workspace; session: Session; onClose: () => void; onOpen?: (pageNodeId: string) => void }) {
  const [src, setSrc] = useState<DumpSource>();
  const [preview, setPreview] = useState<Preview>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<ImportProgress>();
  const [report, setReport] = useState<ImportReport>();
  const [check, setCheck] = useState<{ report: VerifyReport; spot: PageCheck[] }>();
  const [checking, setChecking] = useState<{ done: number; total: number }>();
  const [sel, setSel] = useState<PageCheck>();
  const [side, setSide] = useState<{ original: string; converted: string }>();
  const [marks, setMarks] = useState<Record<string, 'ok' | 'problem'>>({});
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
      setError(friendlyError(e));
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
      setError(friendlyError(e));
      setProgress(undefined);
    }
  }

  async function runCheck() {
    if (!src) return;
    setError(undefined);
    setChecking({ done: 0, total: 0 });
    try {
      const report = await verifyImport(ws.db, src, {
        rootId: ws.rootId,
        only: [...picked],
        drive: navigator.onLine ? session.drive : undefined,
        onProgress: (done, total) => setChecking({ done, total }),
      });
      setCheck({ report, spot: pickSpotCheck(report) });
      setMarks({});
      setSel(undefined);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setChecking(undefined);
    }
  }

  async function look(c: PageCheck) {
    setSel(c);
    setSide(undefined);
    const xml = src && (await src.pageXml(c.onenoteId));
    const body = c.nodeId ? (await ws.db.bodies.get(c.nodeId))?.body : '';
    setSide({ original: xml ? originalLines(xml).join('\n') : '(not in the export)', converted: body ?? '' });
  }

  async function saveReportToDrive(r: ImportReport | { startedAt: string; text: string }, prefix = 'onenote-import') {
    try {
      const dot = await session.drive.findFolder(ws.rootId, '.jnote');
      const dir = dot && (await session.drive.findFolder(dot.id, 'import-report'));
      const text = 'text' in r ? r.text : reportMarkdown(r);
      if (dir) await session.drive.createTextFile(dir.id, `${prefix}-${r.startedAt.replace(/[:.]/g, '-')}.md`, text);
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

      {src && !running && (
        <section>
          <h3>Check the migration</h3>
          <p className="muted">Compares the export with what is now in {APP_NAME} and Drive: page counts, missing text, pictures and files, order, and whether everything has reached Drive.</p>
          <button onClick={() => void runCheck()} disabled={!!checking || picked.size === 0}>{checking ? `Checking… ${checking.done}/${checking.total}` : 'Check now'}</button>
        </section>
      )}

      {check && (
        <section role="status">
          <h3>{check.report.ready ? '✔ Ready to cut over' : '✘ Not ready yet'}</h3>
          <ul>{check.report.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          <p>{check.report.imported} of {check.report.expected.pages} pages imported · {check.report.unsynced.pages} pages and {check.report.unsynced.files} files still to reach Drive</p>
          {check.report.driveMismatches.length > 0 && <ul>{check.report.driveMismatches.map((x) => <li key={x}>{x}</li>)}</ul>}
          <h3>Spot-check ({check.spot.length} pages)</h3>
          <p className="muted">Pages with problems first, then a random sample. Open a page, compare it with OneNote, and mark it.</p>
          <ul className="plain">
            {check.spot.map((c) => (
              <li key={c.onenoteId}>
                <button className={`hit${sel?.onenoteId === c.onenoteId ? ' on' : ''}`} onClick={() => void look(c)}>
                  {marks[c.onenoteId] === 'ok' ? '✔ ' : marks[c.onenoteId] === 'problem' ? '✘ ' : '☐ '}
                  <strong>{c.title}</strong> <span className="muted">· {c.path}</span>
                  {c.problems.map((p) => <div key={p} className="snippet">⚠ {p}</div>)}
                </button>
              </li>
            ))}
          </ul>
          {sel && (
            <div>
              <div className="sidebyside">
                <div><h4>OneNote text</h4><pre className="report">{side?.original ?? 'Loading…'}</pre></div>
                <div><h4>In {APP_NAME} (Markdown)</h4><pre className="report">{side?.converted ?? 'Loading…'}</pre></div>
              </div>
              {sel.nodeId && onOpen && <button className="ghost" onClick={() => onOpen(sel.nodeId!)}>Open page in {APP_NAME}</button>}{' '}
              <button onClick={() => setMarks({ ...marks, [sel.onenoteId]: 'ok' })}>Looks right</button>{' '}
              <button className="ghost" onClick={() => setMarks({ ...marks, [sel.onenoteId]: 'problem' })}>Problem</button>
            </div>
          )}
          <p>
            <button
              onClick={() => {
                const text = verifyMarkdown(check.report, marks);
                download('onenote-migration-check.md', text);
                void saveReportToDrive({ startedAt: check.report.at, text }, 'migration-check');
              }}
            >
              Save check report
            </button>
          </p>
        </section>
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
