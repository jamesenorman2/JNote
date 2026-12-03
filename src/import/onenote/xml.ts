/** Namespace-agnostic helpers: OneNote's XML uses a versioned namespace, so we match on the local name only. */

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(`Invalid XML: ${err.textContent?.slice(0, 120)}`);
  return doc;
}

export const kids = (el: Element, name: string): Element[] => [...el.children].filter((c) => c.localName === name);
export const kid = (el: Element, name: string): Element | undefined => kids(el, name)[0];
export const attr = (el: Element | undefined, name: string): string | undefined => el?.getAttribute(name) ?? undefined;
export const num = (el: Element | undefined, name: string): number | undefined => {
  const v = el?.getAttribute(name);
  const n = v === null || v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : undefined;
};
export const isTrue = (el: Element | undefined, name: string): boolean => el?.getAttribute(name)?.toLowerCase() === 'true';
