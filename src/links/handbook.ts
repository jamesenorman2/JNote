import type { DriveApi } from '../drive/client';
import type { JNoteDB } from '../store/db';
import { parseIndex, type HandbookIndex } from './match';

/** Beside the JNote folder in Drive. The newest `handbook-links-<date>.json` in it is used (written by the Security Handbook's repo). */
export const HANDBOOK_FOLDER = 'Security-Handbook';
const NAME = /^handbook-links-(.+)\.json$/;
const KEY = 'handbook-links';
const CHECK_EVERY = 12 * 3600 * 1000;

interface Saved { fileId: string; text: string }

/** The copy on this device, if any: works offline. */
export async function savedHandbook(db: JNoteDB): Promise<HandbookIndex | undefined> {
  const saved = await db.getKv<Saved>(KEY);
  return saved && parseIndex(saved.text);
}

/** Looks in Drive for a newer list (twice a day at most). Resolves to the new one, or undefined if nothing changed. */
export async function refreshHandbook(db: JNoteDB, drive: DriveApi, rootId: string, now = Date.now()): Promise<HandbookIndex | undefined> {
  if (now - ((await db.getKv<number>(`${KEY}-checked`)) ?? 0) < CHECK_EVERY) return undefined;
  const parent = (await drive.getFile(rootId)).parents?.[0];
  const folder = parent && (await drive.findFolder(parent, HANDBOOK_FOLDER));
  const newest = folder
    ? (await drive.listChildren(folder.id)).filter((f) => NAME.test(f.name) && !f.trashed).sort((a, b) => b.name.localeCompare(a.name) || (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''))[0]
    : undefined;
  let index: HandbookIndex | undefined;
  if (newest && newest.id !== (await db.getKv<Saved>(KEY))?.fileId) {
    const text = await drive.downloadText(newest.id);
    index = parseIndex(text);
    if (index) await db.setKv(KEY, { fileId: newest.id, text } satisfies Saved);
  }
  await db.setKv(`${KEY}-checked`, now);
  return index;
}
