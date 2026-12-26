import type { SearchDoc, Hit } from '../search/search';
import { words } from './match';

/** Other notes on the same subject: found with the words of this note's title and tags. */
export function relatedNotes(self: SearchDoc, search: (q: string) => Hit[], limit = 4): SearchDoc[] {
  const key = [...new Set(words(`${self.title} ${self.tags.join(' ').replace(/-/g, ' ')}`))].filter((w) => w.length > 2 && !/^\d+$/.test(w)).slice(0, 6);
  if (!key.length) return [];
  const wanted = Math.min(2, key.length);
  return search(key.join(' '))
    .filter((h) => h.doc.id !== self.id)
    // Its title has to say so: sharing a common word somewhere in the text is not a link.
    .map((h) => ({ h, shared: words(`${h.doc.title} ${h.doc.tags.join(' ').replace(/-/g, ' ')}`).filter((w, i, all) => key.includes(w) && all.indexOf(w) === i).length }))
    .filter((x) => x.shared >= wanted)
    .sort((a, b) => b.shared - a.shared || b.h.score - a.h.score)
    .slice(0, limit)
    .map((x) => x.h.doc);
}
