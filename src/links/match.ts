/**
 * Works out which Security Handbook pages, stored documents and calculators belong with a note.
 * Everything happens on this device. The list of pages is a private file in Drive (see handbook.ts), never part of this
 * (public) repo. Most notes have nothing to do with security, so it stays silent unless the match is a strong one.
 */
export interface LinkDoc { t: string; u: string; n?: string; f?: 1 }
export interface LinkPage {
  /** Title, or a standard's number. */
  t: string;
  /** A standard's full name. */
  n?: string;
  u: string;
  /** Handbook subjects, e.g. "hvm", "blast". */
  s: string[];
  /** Tags, headings and what people type to find it. */
  w: string;
  d: LinkDoc[];
}
export interface HandbookIndex { kind: 'handbook-links'; v: number; built: string; home: string; pages: LinkPage[] }

export interface NoteText { title: string; body: string; tags?: string[] }
export interface Tool { id: string; title: string; url: string }
export interface Links { pages: LinkPage[]; docs: LinkDoc[]; tools: Tool[] }

const TOOLS: Array<Tool & { subject: string }> = [
  { id: 'vda', title: 'VDA Tool', url: 'https://vda-tool.vercel.app/', subject: 'hvm' },
  { id: 'blast', title: 'Blast Calculator', url: 'https://blast-tool-one.vercel.app/', subject: 'blast' },
];

const safe = (u: unknown): u is string => typeof u === 'string' && u.startsWith('https://');

/** Reads the file from Drive; undefined if it is not what we expect. */
export function parseIndex(text: string): HandbookIndex | undefined {
  try {
    const x = JSON.parse(text) as HandbookIndex;
    if (x?.kind !== 'handbook-links' || x.v !== 1 || !safe(x.home) || !Array.isArray(x.pages)) return undefined;
    const pages = x.pages
      .filter((p) => typeof p?.t === 'string' && safe(p.u) && Array.isArray(p.s))
      .map((p) => ({ ...p, w: String(p.w ?? ''), d: (Array.isArray(p.d) ? p.d : []).filter((d) => typeof d?.t === 'string' && safe(d.u)) }));
    return { ...x, pages };
  } catch {
    return undefined;
  }
}

const STOP = new Set(('a an and are as at be been being but by can could do does for from had has have he her his how i if in into is it its may more most must my no not of off on or our out over '
  + 'per she should so some such than that the their them then there these they this to up us use used using was we were what when where which who why will with would you your '
  + 'about after all also any before both each get got just like make need new note notes one other page see set take two type types way work project projects design general requirement requirements guide guidance '
  + 'system systems standard standards security information test testing level levels date list plan plans review report time site area place room good key point points issue issues question check checklist').split(' '));

/** One spelling per word: lower case, no plural s. */
export const stem = (w: string): string => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
/** The same thing said two ways becomes one word, so "Secured by Design" and "SBD" meet. */
const SAME: Array<[RegExp, string]> = [
  [/hostile vehicle mitigation/g, 'hvm'], [/vehicle security barriers?/g, 'vsb'], [/secured by design/g, 'sbd'],
  [/video surveillance( system)?s?|\bvss\b/g, 'cctv'], [/\b(uas|uav|unmanned aircraft|unmanned aerial vehicles?)\b/g, 'drone'],
  [/perimeter intru(sion|der) detection( system)?s?/g, 'pids'], [/\bvda\b/g, 'vehicle dynamics assessment'], [/martyn[’']s law/g, 'martyns law'],
];
const canonical = (text: string): string => SAME.reduce((t, [re, to]) => t.replace(re, to), text.toLowerCase());
/** Subjects that on their own are enough as a note's title. Any other one-word title needs its text to agree. */
const TOPICS = new Set('hvm vsb bollard blast glazing cctv drone sbd sabre breeam pids turnstile fence fencing lockdown maglock martyns bollards biometric osdp xray'.split(' ').map((w) => (w.endsWith('s') && w !== 'martyns' ? w.slice(0, -1) : w)));
const DOMESTIC = new Set(['fence', 'fencing', 'glazing', 'drone', 'cctv']);

export const words = (text: string): string[] =>
  (canonical(text).match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/** "LPS 1175", "BS EN 1627", "PAS68" and so on, as "lps1175": a number alone (1627) is not enough. */
export function standardsIn(text: string): Set<string> {
  const out = new Set<string>();
  const re = /\b(BS\s*EN\s*ISO|BS\s*EN|BS\s*ISO|EN\s*ISO|BS|EN|ISO|IEC|IWA|PAS|PD|LPS|STS|ASTM\s*F|DHF\s*TS)[\s-]*(\d{2,5}(?:-\d{1,2}){0,2})/gi;
  for (const m of text.matchAll(re)) out.add(family(m[1]) + m[2]);
  return out;
}
const family = (prefix: string): string => {
  const p = prefix.toLowerCase().replace(/\s+/g, '');
  return /^(bseniso|bsen|bsiso|eniso|bs|en|iso|iec)$/.test(p) ? '' : p; // BS EN, EN and ISO versions of a number are the same document
};

interface Prepared { page: LinkPage; title: string[]; terms: Map<string, number>; phrases: string[]; std: Set<string> }

/** Prepared once per index: how rare each word is across the handbook decides how much it says about a note. */
export class LinkMatcher {
  private readonly pages: Prepared[];
  private readonly idf = new Map<string, number>();

  constructor(readonly index: HandbookIndex) {
    this.pages = index.pages.map((page) => {
      const title = [...new Set(words(page.n ? page.n : page.t))];
      const terms = new Map<string, number>();
      for (const w of words(page.w)) terms.set(w, Math.max(terms.get(w) ?? 0, 1));
      for (const w of title) terms.set(w, 3);
      const phrases = page.w.split(';').map((p) => words(p).join(' ')).filter((p) => p.includes(' '));
      return { page, title, terms, phrases: [...new Set([title.join(' '), ...phrases])].filter((p) => p.includes(' ')), std: page.n ? standardsIn(page.t) : new Set<string>() };
    });
    const df = new Map<string, number>();
    for (const p of this.pages) for (const w of p.terms.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    for (const [w, n] of df) this.idf.set(w, Math.log(1 + this.pages.length / n));
  }

  links(note: NoteText, limit = 4): Links {
    const headWords = words(`${note.title} ${(note.tags ?? []).join(' ')}`);
    const head = new Set(headWords);
    const bodyWords = words(note.body.replace(/\]\([^)]*\)/g, ']').slice(0, 40_000));
    const tf = new Map<string, number>();
    for (const w of bodyWords) tf.set(w, (tf.get(w) ?? 0) + 1);
    const flat = ` ${headWords.join(' ')} | ${bodyWords.join(' ')} `;
    const stds = standardsIn(`${note.title} ${note.body}`);

    const scored = this.pages.map((p) => {
      let score = 0;
      let named = 0;
      let titleHits = 0;
      for (const [w, weight] of p.terms) {
        const inHead = head.has(w);
        const n = tf.get(w) ?? 0;
        if (!inHead && !n) continue;
        score += (this.idf.get(w) ?? 0) * weight * (inHead ? 3 : 0) + (this.idf.get(w) ?? 0) * weight * (n ? Math.min(2, 0.5 + Math.log2(n) * 0.5) : 0);
        if (weight === 3) titleHits++;
      }
      const phrases = p.phrases.filter((x) => flat.includes(` ${x} `)).length;
      for (const s of p.std) if (stds.has(s)) named++;
      if (note.body.includes(p.page.u)) named += 3; // the note links to this very page
      // Long pages have more words to match by chance.
      score = score / Math.sqrt(6 + p.terms.size) + phrases * 4 + named * 14;
      // Something definite is needed: the standard by number, a phrase of the page's own, or most of its title.
      const titleInHead = p.title.filter((w) => head.has(w)).length;
      const wanted = bodyWords.length > 1500 ? 3 : 2; // a very long note contains a few of anyone's phrases by chance
      const about = head.size > 0 && head.size <= 5 && titleInHead === head.size && (head.size > 1 || [...head].some((w) => TOPICS.has(w)));
      // "Bollard spacing" is about bollards, whatever else it says. Fences and glass are also things people buy for a house.
      const topical = [...head].some((w) => TOPICS.has(w) && !DOMESTIC.has(w) && p.title.includes(w));
      const definite = named > 0 || about || topical || phrases >= wanted || (phrases > 0 && titleInHead > 0) || (p.title.length > 1 && titleInHead > 0 && titleHits >= Math.max(2, Math.ceil(p.title.length * 0.6)));
      return { p, score: score + (about ? 6 : topical ? 4 : 0), definite };
    });
    const best = scored.filter((x) => x.definite && x.score >= MIN_SCORE).sort((a, b) => b.score - a.score);
    const top = best.length ? best.filter((x) => x.score >= best[0].score * 0.4).slice(0, limit) : [];
    const pages = top.map((x) => x.p.page);

    // The documents behind those pages: the ones named like the note first, files before whole folders.
    const all = new Set([...head, ...tf.keys()]);
    const docs = new Map<string, { d: LinkDoc; score: number }>();
    top.forEach((x, rank) => x.p.page.d.forEach((d) => {
      const hits = [...new Set(words(d.t))].filter((w) => all.has(w)).reduce((n, w) => n + (this.idf.get(w) ?? 0), 0);
      const std = [...standardsIn(d.t)].some((s) => stds.has(s)) ? 20 : 0;
      const score = hits + std + 4 / (rank + 1) - (d.f ? 6 : 0);
      if (!docs.has(d.u) || docs.get(d.u)!.score < score) docs.set(d.u, { d, score });
    }));
    const subjects = new Set(top.slice(0, 2).flatMap((x) => x.p.page.s));
    return {
      pages,
      docs: [...docs.values()].sort((a, b) => b.score - a.score).slice(0, 5).map((x) => x.d),
      tools: TOOLS.filter((t) => subjects.has(t.subject)).map(({ id, title, url }) => ({ id, title, url })),
    };
  }
}
export const MIN_SCORE = 9;

/** A document's name short enough to read at a glance: no filing reference in front, no long remarks behind. */
export function shortName(t: string, max = 90): string {
  const bare = t.replace(/^(OneNote export|Work file|OneDrive file)\s+[\w-]+:\s*/i, '').replace(/^the author's own /i, '');
  const plain = bare.replace(/\s*\([^()]*\)/g, '').split(/(?<=\D)\. /)[0].trim() || bare;
  const s = plain.charAt(0).toUpperCase() + plain.slice(1);
  return s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:—–-]+$/, '').trim()}…`;
}
/** "LPS 1175: Physical security…", without saying the number twice. */
export const pageName = (p: LinkPage): string => (!p.n ? p.t : p.n.toLowerCase().startsWith(p.t.toLowerCase()) ? p.n : `${p.t}: ${p.n}`);
