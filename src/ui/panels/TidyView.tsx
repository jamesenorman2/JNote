import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Session, Workspace } from '../../auth/session';
import { friendlyError } from '../../model/friendly';
import { RESERVED_ROOT_FOLDERS } from '../../model/tree';
import { restoreStrays, sortPages } from '../../store/strays';
import { applyTidy, ORIGINALS, previewTidy, tidyDone, undoTidy, type Preview, type TidyDeps, type TidyResult } from '../../tidy/tidy';
import { parsePlan, PLAN_FILE, type TidyPlan } from '../../tidy/plan';
import { Skeleton } from '../common/Skeleton';
import { toasts } from '../common/toasts';

const NO_PLAN: TidyPlan = { id: 'copies-only', notebooks: [], folders: [], pages: [], merges: [], leave: [] };
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

async function loadPlan(ws: Workspace, session: Session): Promise<TidyPlan> {
  const dot = await session.drive.findFolder(ws.rootId, [...RESERVED_ROOT_FOLDERS][0]);
  const file = dot && (await session.drive.findFile(dot.id, PLAN_FILE));
  return (file && parsePlan(await session.drive.downloadText(file.id))) || NO_PLAN;
}

/** Shows what a tidy-up would do, does it in one tap, and can put it all back. */
export function TidyView({ ws, session, onClose }: { ws: Workspace; session: Session; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview>();
  const [strays, setStrays] = useState(0);
  const [done, setDone] = useState<{ planId: string; at: string }>();
  const [result, setResult] = useState<TidyResult>();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const loading = useSyncExternalStore((cb) => ws.engine.subscribe(cb), () => ws.engine.status.loading);

  const deps = useMemo<TidyDeps>(() => ({
    db: ws.db, rootId: ws.rootId,
    file: (path, folder) => ws.attachments.get(path, folder),
    exclusive: (fn) => ws.engine.exclusive(fn),
    onChange: () => ws.engine.schedulePush(),
  }), [ws]);

  const load = useCallback(async () => {
    setError(undefined);
    setPreview(undefined);
    try {
      if (!navigator.onLine) throw new TypeError('offline');
      await ws.engine.sync();
      await ws.engine.hydrate(); // every note's text is needed to compare them
      // Another sync may well be under way by now, which is fine; being unable to reach Drive is not.
      if (['auth', 'offline', 'error'].includes(ws.engine.status.state)) throw new Error(ws.engine.status.message);
      if (await ws.db.nodes.filter((n) => n.kind === 'page' && n.loaded === false && n.dirty !== 'trash').count()) throw new Error('Some notes have not finished downloading yet.');
      setDone(await tidyDone(ws.db));
      setStrays((await sortPages(ws.db, ws.rootId)).strays.length);
      setPreview(await previewTidy(deps, await loadPlan(ws, session)));
    } catch (e) {
      setError(navigator.onLine ? friendlyError(e) : 'Tidying up needs a connection, so it can check every note first.');
    }
  }, [ws, session, deps]);
  useEffect(() => void load(), [load]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(undefined);
    }
  }
  const tidy = () => run('Tidying up…', async () => {
    setResult(await applyTidy(deps, preview!, skip));
    setDone(await tidyDone(ws.db));
  });
  const putBack = () => run('Putting everything back…', async () => {
    await undoTidy(deps);
    setResult(undefined);
    toasts.ok('Everything is back where it was');
    await load();
  });
  const recover = () => run('Putting them back…', async () => {
    const n = await ws.engine.exclusive(() => restoreStrays(ws.db, ws.rootId));
    ws.engine.schedulePush();
    toasts.ok(`${count(n, 'note')} put back`);
    await load();
  });

  const chosen = preview?.merges.filter((m) => !skip.has(m.key)) ?? [];
  const planDone = !!done && done.planId === preview?.plan.id;
  const nothing = !!preview && !chosen.length && !preview.empty.length && !preview.naming.length && !preview.foldersMoving && !preview.pagesMoving;

  return (
    <div className="import tidy">
      <header className="import-head">
        <h2>Tidy up</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      {error && <p className="error">{error} <button className="ghost" onClick={() => void load()}>Try again</button></p>}
      {!preview && !error && <><p className="muted">Reading every note…{loading ? ` ${loading.toLocaleString()} to go` : ''}</p><Skeleton lines={6} /></>}

      {preview && result && (
        <section>
          <p><strong>Done.</strong> {count(result.notes, 'note')} moved, {count(result.combined + result.copies, 'overlap')} sorted out.
            {result.setAside ? ` ${count(result.setAside, 'empty note')} set aside.` : ''} Google Drive takes a few minutes to catch up, so leave the app open until the badge says Saved.</p>
          <p className="muted">Originals of anything combined are in the “{ORIGINALS}” notebook.</p>
          {!!result.skipped.length && <p className="muted">Left as they were, because something in them could not be read: {result.skipped.join(', ')}.</p>}
          <p><button className="primary" onClick={onClose}>See my notes</button> <button onClick={() => void putBack()} disabled={!!busy}>Put it all back</button></p>
        </section>
      )}

      {preview && !result && (
        <>
          {strays > 0 && (
            <section className="tidy-card">
              <p><strong>{count(strays, 'note')} never reached your library.</strong> {strays === 1 ? 'It was' : 'They were'} left behind on this device when an import broke off.</p>
              <button className="primary" onClick={() => void recover()} disabled={!!busy}>Put {strays === 1 ? 'it' : 'them'} back</button>
            </section>
          )}
          {done && (
            <p className="muted">Last tidied {new Date(done.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. <button className="ghost" onClick={() => void putBack()} disabled={!!busy}>Put it all back</button></p>
          )}
          {nothing ? <p>Everything is in order.</p> : (
            <>
              <p className="muted">Nothing is deleted. Originals and second copies go to a “{ORIGINALS}” notebook, and you can put it all back.</p>
              {!planDone && !!preview.plan.notebooks.length && (
                <>
                  <h3>Your notebooks</h3>
                  <ul className="plain">{preview.plan.notebooks.map((n) => <li key={n.name} className="tidy-row"><strong>{n.name}</strong><span className="muted">{n.about}</span></li>)}</ul>
                </>
              )}
              {!!preview.merges.length && (
                <>
                  <h3>Duplicates and overlaps</h3>
                  <ul className="plain">
                    {preview.merges.map((m) => (
                      <li key={m.key}>
                        <label className="tidy-row">
                          <span><input type="checkbox" checked={!skip.has(m.key)} onChange={() => setSkip((s) => { const t = new Set(s); if (!t.delete(m.key)) t.add(m.key); return t; })} /> <strong>{m.title}</strong></span>
                          <span className="muted">{m.same ? `${count(m.ids.length, 'copy', 'copies')}, keep one` : `${m.ids.length} notes into one: ${m.titles.join(' + ')}`}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {(!!preview.empty.length || !!preview.naming.length) && (
                <p className="muted">
                  {!!preview.naming.length && `${count(preview.naming.length, 'untitled note')} will be named after ${preview.naming.length === 1 ? 'its' : 'their'} first line. `}
                  {!!preview.empty.length && `${count(preview.empty.length, 'empty note')} will be set aside.`}
                </p>
              )}
              <p><button className="primary" onClick={() => void tidy()} disabled={!!busy}>{busy ?? 'Tidy up'}</button></p>
            </>
          )}
        </>
      )}
    </div>
  );
}
