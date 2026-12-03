import type { JNoteDB } from '../store/db';
import type { Repo } from '../store/repo';
import type { Proposal } from './agent';
import type { NotesAccess } from './notes';

/** Write an accepted proposal into the notebook (it then syncs to Drive like any edit). Returns the page's node id. */
export async function applyProposal(ws: { db: JNoteDB; repo: Repo }, notes: NotesAccess, p: Proposal): Promise<string> {
  if (p.kind === 'new') {
    return ws.repo.createPageWith(p.sectionId, { title: p.title, body: p.body, tags: p.tags, extra: { source: 'jnote-ai' } });
  }
  const page = notes.read(p.pageId);
  if (!page) throw new Error('That page no longer exists.');
  const now = await ws.db.bodies.get(await ws.db.currentId(page.nodeId));
  if ((now?.body ?? '') !== p.before) throw new Error('The page changed after this was proposed. Ask again so it is based on the latest text.');
  await ws.repo.replacePageBody(page.nodeId, p.after);
  return page.nodeId;
}
