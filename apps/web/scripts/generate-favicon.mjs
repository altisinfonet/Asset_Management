// Renders the web app's tab icons from the placeholder brand mark (apps/mobile/assets/brand/mark.svg).
//
// PLACEHOLDER ART (AT-046): the mark is the stand-in of the mobile app until the founder's brand
// (F-15) and product name (F-30) exist. Replace the mark, run this script again and commit the files:
//
//   node apps/web/scripts/generate-favicon.mjs
//
// It uses the Chromium of Playwright that apps/web installs for its end-to-end tests (no new
// dependency): `pnpm --filter @assettracker/web exec playwright install chromium` once if missing.
//
// Outputs (apps/web/src/app, the Next.js metadata file conventions, copied into the static export):
//   favicon.ico     16, 32 and 48 px (PNG-encoded entries), transparent: `/favicon.ico`
//   icon.svg        the mark cropped to its square, for browsers that take an SVG tab icon
//   apple-icon.png  180 x 180, opaque: the mark on the dark sidebar background (iOS home screen)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(webDir, 'src', 'app');
const source = readFileSync(
  join(webDir, '..', 'mobile', 'assets', 'brand', 'mark.svg'),
  'utf8',
).replace(/<!--[\s\S]*?-->\s*/g, '');

/** The mark fills the central 60% of its 1024 canvas (for the Android safe zone): crop to it. */
const CROP = '196 196 632 632';
const svg = source
  .replace('viewBox="0 0 1024 1024" width="1024" height="1024"', `viewBox="${CROP}"`)
  .trim();
if (!svg.includes(CROP)) throw new Error('mark.svg: unexpected root element, update CROP');

/** The dark theme colour (layout.tsx `themeColor`), behind the mark on the opaque iOS icon. */
const DARK_BG = '#0B1120';

const requireFromWeb = createRequire(join(webDir, 'package.json'));
const { chromium } = requireFromWeb('@playwright/test');

/** One PNG of `size` px: the mark with `pad` of the size around it, on `background` (null = none). */
async function render(tab, size, { pad = 0, background = null } = {}) {
  const inner = Math.round(size * (1 - 2 * pad));
  const offset = Math.round((size - inner) / 2);
  await tab.setViewportSize({ width: size, height: size });
  await tab.setContent(`<!doctype html><html><head><style>
    html, body { margin: 0; width: ${size}px; height: ${size}px; overflow: hidden;
      background: ${background ?? 'transparent'}; }
    .mark { position: absolute; left: ${offset}px; top: ${offset}px; width: ${inner}px; height: ${inner}px; }
    .mark svg { width: 100%; height: 100%; display: block; }
  </style></head><body><div class="mark">${svg}</div></body></html>`);
  return tab.screenshot({ omitBackground: background === null, type: 'png' });
}

/** An ICO file holding PNG images (every current browser reads PNG-encoded ICO entries). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

const browser = await chromium.launch();
try {
  const tab = await browser.newPage({ deviceScaleFactor: 1 });
  const images = [];
  for (const size of [16, 32, 48]) images.push({ size, png: await render(tab, size) });
  writeFileSync(join(appDir, 'favicon.ico'), ico(images));
  console.log('wrote src/app/favicon.ico');
  writeFileSync(
    join(appDir, 'apple-icon.png'),
    await render(tab, 180, { pad: 0.12, background: DARK_BG }),
  );
  console.log('wrote src/app/apple-icon.png');
  writeFileSync(join(appDir, 'icon.svg'), `${svg}\n`);
  console.log('wrote src/app/icon.svg');
} finally {
  await browser.close();
}
