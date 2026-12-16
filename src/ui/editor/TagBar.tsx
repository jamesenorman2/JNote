import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Workspace } from '../../auth/session';

/** Tag chips for the open page, with an add box. Tags live in the page's header (`tags:`). */
export function TagBar({ ws, pageId }: { ws: Workspace; pageId: string }) {
  const tags = useLiveQuery(async () => (await ws.db.nodes.get(await ws.db.currentId(pageId)))?.meta?.tags ?? [], [ws, pageId]) ?? [];
  const [draft, setDraft] = useState('');

  const add = () => {
    if (!draft.trim()) return;
    void ws.repo.setPageTags(pageId, [...tags, ...draft.split(',')]);
    setDraft('');
  };

  return (
    <div className="tagbar" aria-label="Tags">
      {tags.map((t) => (
        <span className="chip" key={t}>
          #{t}
          <button aria-label={`Remove tag ${t}`} onClick={() => void ws.repo.setPageTags(pageId, tags.filter((x) => x !== t))}>×</button>
        </span>
      ))}
      <input
        value={draft}
        placeholder="＋ tag"
        aria-label="Add tag"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ',') && (e.preventDefault(), add())}
        onBlur={add}
      />
    </div>
  );
}
