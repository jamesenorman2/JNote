import { Document, parse, visit } from 'yaml';

/** Front-matter fields JNote understands. Unknown keys are preserved untouched. */
export interface PageMeta {
  id?: string;
  title?: string;
  created?: string;
  modified?: string;
  tags?: string[];
  layout?: 'flow' | 'canvas';
  /** Bookmark colour (see model/colors.ts). */
  color?: string;
  [extra: string]: unknown;
}

export interface ParsedPage {
  meta: PageMeta;
  body: string;
  /** True if the file had no usable front matter (e.g. written by an AI tool). */
  hadFrontMatter: boolean;
}

const KEY_ORDER = ['id', 'title', 'created', 'modified', 'tags', 'layout'];
const FM = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parsePage(text: string): ParsedPage {
  const m = FM.exec(text);
  if (!m) return { meta: {}, body: text.replace(/^﻿/, ''), hadFrontMatter: false };
  let meta: PageMeta = {};
  try {
    const data = parse(m[1], { schema: 'core' }) as unknown;
    // YAML would turn unquoted timestamps into Dates with the default schema; 'core' keeps them as strings.
    if (data && typeof data === 'object' && !Array.isArray(data)) meta = data as PageMeta;
  } catch {
    // Broken YAML: keep the whole file as body so nothing is lost, and treat as having no front matter.
    return { meta: {}, body: text, hadFrontMatter: false };
  }
  if (meta.tags !== undefined && !Array.isArray(meta.tags)) {
    meta.tags = String(meta.tags)
      .split(/[,\s]+/)
      .filter(Boolean);
  }
  if (meta.tags) meta.tags = meta.tags.map(String);
  for (const k of ['id', 'title', 'created', 'modified'] as const) {
    if (meta[k] !== undefined && typeof meta[k] !== 'string') meta[k] = String(meta[k]);
  }
  return { meta, body: text.slice(m[0].length).replace(/^\r?\n/, ''), hadFrontMatter: true };
}

export function serializePage(meta: PageMeta, body: string): string {
  const ordered: Record<string, unknown> = {};
  for (const k of KEY_ORDER) if (meta[k] !== undefined && meta[k] !== '') ordered[k] = meta[k];
  for (const k of Object.keys(meta)) if (!(k in ordered) && meta[k] !== undefined) ordered[k] = meta[k];
  const doc = new Document(ordered);
  visit(doc, {
    Seq(_, node) {
      node.flow = true; // tags: [a, b] reads better than one line per tag
    },
  });
  const yaml = doc.toString({ lineWidth: 0, flowCollectionPadding: false }).trimEnd();
  const trimmed = body.replace(/^\n+/, '').replace(/\s+$/, '');
  return `---\n${yaml}\n---\n${trimmed ? trimmed + '\n' : ''}`;
}

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

/** Turn a page title into a safe file name (without extension). */
export function fileNameFromTitle(title: string): string {
  const cleaned = title.replace(ILLEGAL, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120).trim();
  return cleaned || 'Untitled';
}

/** First free name among `taken`, adding " (2)", " (3)"… */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const set = new Set([...taken].map((n) => n.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})`;
    if (!set.has(candidate.toLowerCase())) return candidate;
  }
}

export const PAGE_EXT = '.md';
export const isPageFile = (name: string): boolean => name.toLowerCase().endsWith(PAGE_EXT);
export const stripExt = (name: string): string => name.replace(/\.md$/i, '');
