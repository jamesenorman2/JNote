import { AuthError, DriveClient } from '../drive/client';
import { GoogleAuth } from './google';
import { JNoteDB } from '../store/db';
import { Repo } from '../store/repo';
import { Attachments } from '../store/attachments';
import { Bin } from '../store/bin';
import { History } from '../store/history';
import { Share } from '../store/share';
import { SyncEngine } from '../sync/engine';
import { SearchService } from '../search/service';

const SAVED = 'jnote.rootId';

export const savedRootId = (): string | null => localStorage.getItem(SAVED);

export interface Session {
  auth: GoogleAuth;
  drive: DriveClient;
}

/** Drive client whose token problems are reported in a way the sync engine understands (offline vs. sign in). */
export function createSession(clientId: string): Session {
  const auth = new GoogleAuth(clientId);
  const drive = new DriveClient(async () => {
    if (!navigator.onLine) throw new TypeError('offline');
    try {
      return await auth.getToken();
    } catch (e) {
      if (e instanceof TypeError) throw e; // network trouble reaching the sign-in server: offline, not signed out
      throw new AuthError((e as Error).message);
    }
  });
  return { auth, drive };
}

export interface Workspace {
  db: JNoteDB;
  engine: SyncEngine;
  repo: Repo;
  attachments: Attachments;
  bin: Bin;
  history: History;
  share: Share;
  search: SearchService;
  rootId: string;
}

export function openWorkspace(session: Session, rootId: string): Workspace {
  localStorage.setItem(SAVED, rootId);
  const db = new JNoteDB(`jnote-${rootId}`);
  const engine = new SyncEngine(db, session.drive, rootId);
  const repo = new Repo(db, rootId, () => engine.schedulePush());
  const attachments = new Attachments(db, session.drive, () => engine.schedulePush());
  const bin = new Bin(session.drive, engine);
  const history = new History(db, session.drive, repo, engine);
  const share = new Share(session.drive, rootId);
  const search = new SearchService(db, rootId);
  engine.start();
  search.start();
  // Ask the browser not to evict our offline copy under storage pressure (important on phones).
  void navigator.storage?.persist?.();
  return { db, engine, repo, attachments, bin, history, share, search, rootId };
}

export async function closeWorkspace(ws: Workspace, session: Session): Promise<void> {
  ws.engine.stop();
  ws.search.stop();
  session.auth.signOut();
  ws.db.close();
  await JNoteDB.delete(ws.db.name);
  localStorage.removeItem(SAVED);
}
