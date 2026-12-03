const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

/** ULID: 26 chars, sortable by creation time. Used as the stable page id in front matter. */
export function ulid(now = Date.now(), random: (n: number) => Uint8Array = randomBytes): string {
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (const b of random(16)) rand += ALPHABET[b % 32];
  return time + rand;
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Temporary id for something not yet created in Drive. */
export const localId = (): string => `local-${ulid()}`;
export const isLocalId = (id: string): boolean => id.startsWith('local-');
