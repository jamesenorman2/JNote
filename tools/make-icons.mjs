// Makes every app icon from one drawing, in the same style as James's other apps (Do It, People):
// a pure black square with one simple, thick, rounded pure-white line glyph (here a page with a folded corner).
// Run with `npm run icons`. File names carry a version (V) so phones and browsers pick up a new icon.
import sharp from 'sharp';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const V = 'v2';
const INK = '#ffffff';
const S = `stroke="${INK}" stroke-width="30" fill="none" stroke-linecap="round" stroke-linejoin="round"`;

// Drawn on a 512 grid around (256, 256); stays inside the maskable safe circle (radius 204).
const mark = `
  <path d="M 161 152 Q 161 128 185 128 H 291 L 351 188 V 360 Q 351 384 327 384 H 185 Q 161 384 161 360 Z" ${S}/>
  <path d="M 211 262 H 301 M 211 320 H 271" ${S}/>`;

/** Square icon. The OS rounds the corners itself, so the tile is a plain square like the other apps. */
const icon = () => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="#000000"/>${mark}</svg>`;

/** Windows .ico holding PNG images (supported since Vista). */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

const png = (size) => sharp(Buffer.from(icon())).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

rmSync('public/icons', { recursive: true, force: true });
mkdirSync('public/icons', { recursive: true });
writeFileSync(`public/icons/app-${V}.svg`, icon());
for (const [name, size] of [['32', 32], ['192', 192], ['512', 512], ['maskable-512', 512], ['apple-180', 180]])
  writeFileSync(`public/icons/app-${V}-${name}.png`, await png(size));

// Windows desktop app (Tauri).
mkdirSync('src-tauri/icons', { recursive: true });
for (const [name, size] of [['32x32.png', 32], ['64x64.png', 64], ['128x128.png', 128], ['128x128@2x.png', 256], ['icon.png', 512]])
  writeFileSync(`src-tauri/icons/${name}`, await png(size));
writeFileSync('src-tauri/icons/icon.ico', ico(await Promise.all([16, 24, 32, 48, 64, 256].map(async (size) => ({ size, data: await png(size) })))));
console.log(`icons ${V} written`);
