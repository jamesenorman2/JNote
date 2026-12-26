import { useState } from 'react';
import type { Workspace } from '../../auth/session';
import { pageName, shortName, type LinkMatcher } from '../../links/match';
import { useNoteLinks } from './useLinks';

const OPEN = 'jnote.linkedOpen';
const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const Out = ({ href, title, children }: { href: string; title?: string; children: React.ReactNode }) => <a href={href} title={title} target="_blank" rel="noopener noreferrer">{children}</a>;

/**
 * One quiet line under the note saying what it is linked to; it opens to show the handbook pages, the real documents behind
 * them, the calculator that goes with them and other notes on the same subject. Nothing linked, nothing shown.
 */
export function LinkedStrip({ ws, matcher, pageId, title, onOpenPage }: { ws: Workspace; matcher: LinkMatcher | undefined; pageId: string; title: string; onOpenPage: (id: string) => void }) {
  const links = useNoteLinks(ws, matcher, pageId);
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) === '1');
  if (!links || !(links.pages.length || links.notes.length)) return null;
  const { pages, docs, tools, notes } = links;
  const summary = [pages.length && n(pages.length, 'handbook page'), docs.length && n(docs.length, 'document'), ...tools.map((t) => t.title), notes.length && n(notes.length, 'note')].filter(Boolean).join(' · ');
  const toggle = () => { localStorage.setItem(OPEN, open ? '0' : '1'); setOpen(!open); };
  const home = matcher?.index.home;
  return (
    <section className={`linked${open ? ' open' : ''}`} aria-label="Linked">
      <button className="linked-head" aria-expanded={open} onClick={toggle}><strong>Linked</strong><span>{summary}</span></button>
      {open && (
        <div className="linked-body">
          {pages.length > 0 && (
            <div><h4>Handbook</h4><ul>
              {pages.map((p) => <li key={p.u}><Out href={p.u}>{pageName(p)}</Out></li>)}
              {home && <li><Out href={`${home}/?q=${encodeURIComponent(title)}`}>Search the handbook for this</Out></li>}
            </ul></div>
          )}
          {docs.length > 0 && (
            <div><h4>Documents</h4><ul>
              {docs.map((d) => <li key={d.u}><Out href={d.u} title={d.t}>{shortName(d.t)}</Out>{(d.n || d.f) && <span className="muted"> {[d.n, d.f && 'folder'].filter(Boolean).join(', ')}</span>}</li>)}
              {home && <li><Out href={`${home}/documents/`}>All stored documents</Out></li>}
            </ul></div>
          )}
          {tools.length > 0 && <div><h4>Calculators</h4><ul>{tools.map((t) => <li key={t.id}><Out href={t.url}>{t.title}</Out></li>)}</ul></div>}
          {notes.length > 0 && (
            <div><h4>Notes</h4><ul>
              {notes.map((x) => <li key={x.id}><button onClick={() => onOpenPage(x.id)}>{x.title}</button><span className="muted"> {x.from ? 'links here' : x.where}</span></li>)}
            </ul></div>
          )}
        </div>
      )}
    </section>
  );
}
