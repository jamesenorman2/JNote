import { AuthError, DriveError } from '../drive/client';

/**
 * Turn whatever went wrong into one plain sentence that says what happened and whether anything was lost, instead of
 * "Drive API 403: Forbidden". The original text stays available as `technical` for the sync panel.
 */
export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  if (e instanceof AuthError) return 'Google needs you to sign in again. Your changes are safe on this device.';
  if (e instanceof TypeError || /failed to fetch|networkerror|load failed|offline/i.test(raw))
    return "Couldn't reach Google Drive. Your changes are safe on this device and will upload when the connection is back.";
  if (e instanceof DriveError) {
    if (e.status === 401) return 'Google needs you to sign in again. Your changes are safe on this device.';
    if (e.status === 403 && /storageQuota|quota.*storage|storage.*full/i.test(raw))
      return 'Your Google Drive is full, so changes cannot upload. Free up space in Drive; your changes are safe on this device.';
    if (e.status === 403 && /rate|quota/i.test(raw)) return 'Google Drive asked JNote to slow down. It will try again in a moment.';
    if (e.status === 403) return "Google Drive refused access to this item. It may belong to someone else, or JNote's permission was removed.";
    if (e.status === 404) return 'That item is no longer in Google Drive. It may have been deleted on another device.';
    if (e.status === 429 || e.status >= 500) return 'Google Drive is having trouble just now. JNote will try again shortly.';
    if (e.status === 413) return 'That file is too large to upload.';
  }
  if (/QuotaExceededError|quota/i.test(raw) && !(e instanceof DriveError))
    return 'This device is out of storage space for JNote. Free some space, then try again.';
  // Messages we wrote ourselves are already readable; keep them.
  if (raw && !/^Drive API \d+/.test(raw) && raw.length < 240) return raw;
  return 'Something went wrong. Your notes are safe; please try again.';
}
