import { useEffect, useRef, useState } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import type { Session, Workspace } from '../auth/session';
import { askNotes, parseAnswer, type Proposal } from '../ai/agent';
import { applyProposal } from '../ai/apply';
import { makeSend } from '../ai/claude';
import { loadNotes, type LocalNotes, type PageRef } from '../ai/notes';
import { DiffView } from './DiffView';

interface Turn {
  question: string;
  answer?: string;
  seen?: Map<string, PageRef>;
  proposals: Array<{ p: Proposal; state: 'pending' | 'applied' | 'rejected'; error?: string; nodeId?: string }>;
  note?: string;
  error?: string;
}

const EXAMPLES = ['What did we decide at the last Riverside meeting?', 'Which pages mention the survey, and what is outstanding?', 'Summarise my notes from this week'];

export function AskView({ ws, session, onOpen, onClose }: { ws: Workspace; session: Session; onOpen: (nodeId: string) => void; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const notes = useRef<{ n: LocalNotes; at: number } | undefined>(undefined);
  const history = useRef<Anthropic.MessageParam[]>([]);
  const seen = useRef(new Map<string, PageRef>());
  const abort = useRef<AbortController | undefined>(undefined);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [turns, status]);

  const fresh = async (): Promise<LocalNotes> => {
    if (!notes.current || Date.now() - notes.current.at > 30_000) notes.current = { n: await loadNotes(ws.db, ws.rootId), at: Date.now() };
    return notes.current.n;
  };

  async function submit(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput('');
    setBusy(true);
    const idx = turns.length;
    setTurns((t) => [...t, { question: q, proposals: [] }]);
    const update = (patch: Partial<Turn>) => setTurns((t) => t.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
    abort.current = new AbortController();
    try {
      const r = await askNotes({
        send: makeSend(session.auth.getToken), notes: await fresh(), question: q, history: history.current, seen: seen.current,
        onStatus: setStatus, signal: abort.current.signal,
      });
      history.current = r.messages;
      seen.current = r.seen;
      update({
        answer: r.answer || (r.proposals.length ? 'I have proposed changes below.' : 'Claude did not return an answer. Try asking again.'), seen: r.seen, proposals: r.proposals.map((p) => ({ p, state: 'pending' as const })),
        note: r.stopped === 'turns' ? 'I stopped searching because it was taking too many steps. Ask again more specifically.' : r.stopped === 'length' ? 'The answer was cut short.' : r.stopped === 'refusal' ? 'Claude declined to answer that.' : undefined,
      });
    } catch (e) {
      update({ error: (e as Error).name === 'AbortError' ? 'Stopped.' : (e as Error).message });
    } finally {
      setBusy(false);
      setStatus('');
    }
  }

  /** Cited ids are permanent page ids; the app opens pages by their current node id. */
  async function open(pageId: string) {
    onOpen((await fresh()).read(pageId)?.nodeId ?? pageId);
  }

  async function decide(ti: number, pi: number, accept: boolean) {
    const set = (patch: Partial<Turn['proposals'][number]>) =>
      setTurns((t) => t.map((x, i) => (i === ti ? { ...x, proposals: x.proposals.map((y, j) => (j === pi ? { ...y, ...patch } : y)) } : x)));
    if (!accept) return set({ state: 'rejected' });
    try {
      const nodeId = await applyProposal(ws, await fresh(), turns[ti].proposals[pi].p);
      notes.current = undefined; // the notes changed: read them again next time
      set({ state: 'applied', nodeId, error: undefined });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  }

  return (
    <div className="import ask">
      <header className="import-head">
        <h2>Ask my notes</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">Claude searches and reads your pages to answer, and links the pages it used. It can propose edits or new pages, but nothing changes until you accept it. Your page text is sent to Claude for each question.</p>

      {turns.length === 0 && (
        <ul className="plain">
          {EXAMPLES.map((e) => <li key={e}><button className="hit" onClick={() => void submit(e)}>{e}</button></li>)}
        </ul>
      )}

      {turns.map((t, ti) => (
        <section key={ti} className="turn">
          <p className="q">{t.question}</p>
          {t.answer !== undefined && (
            <div className="answer">
              {parseAnswer(t.answer, t.seen ?? new Map()).map((part, i) =>
                'cite' in part ? (
                  <button key={i} className="cite" title={part.cite.where} onClick={() => void open(part.cite.id)}>{part.label}</button>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
            </div>
          )}
          {t.note && <p className="muted">{t.note}</p>}
          {t.error && <p className="error" role="alert">{t.error}</p>}
          {t.proposals.map((x, pi) => (
            <div key={pi} className="proposal">
              <strong>{x.p.kind === 'edit' ? `Proposed edit: ${x.p.title}` : `Proposed new page: ${x.p.title}`}</strong>
              {x.p.kind === 'new' && <div className="muted">in {x.p.sectionPath}{x.p.tags.length ? ` · ${x.p.tags.map((g) => `#${g}`).join(' ')}` : ''}</div>}
              {x.p.summary && <div className="muted">{x.p.summary}</div>}
              <DiffView before={x.p.kind === 'edit' ? x.p.before : ''} after={x.p.kind === 'edit' ? x.p.after : x.p.body} />
              {x.error && <p className="error" role="alert">{x.error}</p>}
              {x.state === 'pending' && (
                <div className="row">
                  <button onClick={() => void decide(ti, pi, true)}>Accept</button>
                  <button className="ghost" onClick={() => void decide(ti, pi, false)}>Reject</button>
                </div>
              )}
              {x.state === 'applied' && <p className="muted">Applied. <button className="cite" onClick={() => x.nodeId && onOpen(x.nodeId)}>Open the page</button></p>}
              {x.state === 'rejected' && <p className="muted">Rejected. Nothing was changed.</p>}
            </div>
          ))}
        </section>
      ))}

      {busy && (
        <p className="muted" role="status">{status || 'Working…'} <button className="ghost" onClick={() => abort.current?.abort()}>Stop</button></p>
      )}
      <div ref={end} />
      <form className="askbox" onSubmit={(e) => { e.preventDefault(); void submit(input); }}>
        <input className="searchbox" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask a question about your notes" aria-label="Question" disabled={busy} autoFocus />
        <button type="submit" disabled={busy || !input.trim()}>Ask</button>
      </form>
    </div>
  );
}
