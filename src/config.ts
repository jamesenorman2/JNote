import type { JNoteLocation } from './drive/bootstrap';

export const config = {
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '',
  location: {
    parentFolder: (import.meta.env.VITE_JNOTE_PARENT_FOLDER as string | undefined)?.trim() || '0 - Ai Brain',
    folder: (import.meta.env.VITE_JNOTE_FOLDER as string | undefined)?.trim() || 'JNote',
  } satisfies JNoteLocation,
};
