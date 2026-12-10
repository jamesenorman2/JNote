import { cleanCrop, type Crop } from './canvas';

/**
 * Size and crop of a picture in a normal page, kept in the Markdown image title so the page stays plain Markdown:
 * `![photo](_attachments/…/photo.jpg "w=320; crop=0.1,0,0.05,0")`. `w` is the shown width in 15px-baseline pixels;
 * crop is the fraction trimmed from the left, top, right and bottom. The picture file itself is never changed.
 * Any other title text is kept.
 */
export interface PictureLook { w?: number; crop?: Crop; rest: string }

export function parsePictureTitle(title: string | null | undefined): PictureLook {
  const out: PictureLook = { rest: '' };
  const rest: string[] = [];
  for (const part of String(title ?? '').split(';').map((p) => p.trim()).filter(Boolean)) {
    const w = part.match(/^w=(\d+(?:\.\d+)?)$/);
    const c = part.match(/^crop=([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/);
    if (w && Number(w[1]) >= 24) out.w = Math.round(Number(w[1]));
    else if (c) out.crop = cleanCrop({ l: Number(c[1]), t: Number(c[2]), r: Number(c[3]), b: Number(c[4]) });
    else rest.push(part);
  }
  out.rest = rest.join('; ');
  return out;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
export function pictureTitle(look: PictureLook): string | null {
  const parts: string[] = [];
  if (look.w) parts.push(`w=${Math.round(look.w)}`);
  const c = look.crop && cleanCrop(look.crop);
  if (c) parts.push(`crop=${r4(c.l)},${r4(c.t)},${r4(c.r)},${r4(c.b)}`);
  if (look.rest) parts.push(look.rest);
  return parts.length ? parts.join('; ') : null;
}
