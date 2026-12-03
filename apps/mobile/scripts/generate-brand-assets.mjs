// Renders the app icon and splash PNGs from the source mark (assets/brand/mark.svg).
//
// PLACEHOLDER ART (0.3.6): the mark is a stand-in until the founder's brand (F-15) and product name
// (F-30) exist. Replace assets/brand/mark.svg (and the colours below if the brand needs them), run
// this script again and commit the PNGs:
//
//   node apps/mobile/scripts/generate-brand-assets.mjs
//
// It uses the Chromium of Playwright that apps/web already installs for its end-to-end tests (no new
// dependency): `pnpm --filter @assettracker/web exec playwright install chromium` once if missing.
//
// Outputs (apps/mobile/assets):
//   icon.png                 1024 x 1024, opaque: the mark on the dark redesign background (iOS, Expo Go)
//   adaptive-icon.png        1024 x 1024, transparent: Android adaptive-icon foreground (the mark inside
//                            the 66% safe zone); the background is app.json `adaptiveIcon.backgroundColor`
//   splash-icon.png          1024 x 1024, transparent: the splash image (expo-splash-screen and the
//                            in-app launch screen), on the dark or light splash background
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(appDir, '..', '..');
const assetsDir = join(appDir, 'assets');
const mark = readFileSync(join(assetsDir, 'brand', 'mark.svg'), 'utf8').replace(
  /<!--[\s\S]*?-->/g,
  '',
);

/** The redesign's dark screen background (tokens.json mobile.color.dark.bg). */
const DARK_BG = '#1F2440';

// Playwright from apps/web (a devDependency there), resolved without adding it to this app.
const requireFromWeb = createRequire(join(repoDir, 'apps', 'web', 'package.json'));
const { chromium } = requireFromWeb('@playwright/test');

/**
 * One PNG: the mark scaled to `scale` of the canvas, on `background` (null = transparent). The icon
 * gets a soft violet glow behind the mark so it does not look flat on the navy.
 */
function page({ scale, background, glow = false }) {
  const size = Math.round(1024 * scale);
  const offset = Math.round((1024 - size) / 2);
  return `<!doctype html><html><head><style>
    html, body { margin: 0; width: 1024px; height: 1024px; overflow: hidden;
      background: ${background ?? 'transparent'}; }
    .glow { position: absolute; inset: 0;
      background: radial-gradient(circle at 50% 46%, rgba(124, 58, 237, 0.35), rgba(200, 35, 122, 0.12) 38%, transparent 62%); }
    .mark { position: absolute; left: ${offset}px; top: ${offset}px; width: ${size}px; height: ${size}px; }
    .mark svg { width: 100%; height: 100%; display: block; }
  </style></head><body>${glow ? '<div class="glow"></div>' : ''}<div class="mark">${mark}</div></body></html>`;
}

const outputs = [
  { file: 'icon.png', scale: 1.12, background: DARK_BG, glow: true },
  { file: 'adaptive-icon.png', scale: 0.8, background: null },
  { file: 'splash-icon.png', scale: 0.92, background: null },
];

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 1024 },
    deviceScaleFactor: 1,
  });
  const tab = await context.newPage();
  for (const o of outputs) {
    await tab.setContent(page(o));
    const png = await tab.screenshot({ omitBackground: o.background === null, type: 'png' });
    writeFileSync(join(assetsDir, o.file), png);
    console.log(`wrote assets/${o.file}`);
  }
} finally {
  await browser.close();
}
