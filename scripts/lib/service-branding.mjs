// @ts-check
/**
 * The operator's logo and browser tab icon on the website and the documentation site (ED-103). Both are static
 * exports; their own small servers (`scripts/serve-static.mjs`) ask the API what the operator set in the operator
 * console (Settings > Branding, `GET /v1/public/settings`) and serve it from their own origin: no script in the
 * browser, no CORS, no wider Content Security Policy.
 *
 *   /brand/brand.css      linked by every page. The file in `public/` is empty (the product's own mark shows); with an
 *                         operator's logo the server answers a style that shows the logo in the mark's place.
 *   /brand/<sha256>.png   the operator's logo and icon; the name is the content, so a browser may keep it for ever.
 *   /brand/icon.svg       the product's own icon, a plain file.
 *
 * The tab icon's address is written into the page by the server, not kept the same for every icon: Chrome and Edge
 * remember the icon of an address for days and do not ask again (measured, AUDIT B.143), so a changed icon needs
 * another address. The link is put into the finished HTML (`applyExportIcon`), outside React, like the policy's meta
 * tag: React leaves it alone, and no inline script (whose hash is in the policy) changes.
 *
 * Nobody waits for the API: the settings are read on a timer and answered from memory. When the API is down, slow or
 * sends something unexpected, the last good logo and icon stay. Nothing is written to disk.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const BRAND_CSS_PATH = '/brand/brand.css';
/** The icon link `applyExportIcon` writes into every page; the server swaps it for the operator's. */
export const DEFAULT_ICON_LINK = '<link rel="icon" href="/brand/icon.svg" data-brand-icon=""/>';

/** The only image addresses ever asked for, whatever the API's answer says. */
const IMAGE_URL = /^\/v1\/public\/images\/([0-9a-f]{64})\.png$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SETTINGS_BYTES = 16 * 1024;
/** The API stores a logo inside 480 x 160 and an icon of 96 x 96: at most about 300 KB even uncompressed. */
const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_SIDE = 4096;

/** @typedef {{ id: string, width: number, height: number, bytes: Buffer }} BrandImage */
/** @typedef {{ status: number, headers: Record<string, string>, body: Buffer | string }} BrandAnswer */

/** @param {string} dir @returns {string[]} */
function htmlFiles(dir) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.html'))
    .map((name) => path.join(dir, name));
}

/**
 * Writes the product's icon link into every page of an export (after `next build`; idempotent).
 * @param {string} outDir
 * @returns {number} the number of pages
 */
export function applyExportIcon(outDir) {
  const files = htmlFiles(outDir);
  for (const file of files) {
    const html = readFileSync(file, 'utf8');
    if (html.includes(DEFAULT_ICON_LINK)) continue;
    if (!html.includes('</head>')) throw new Error(`${file} has no </head>`);
    writeFileSync(
      file,
      html.replace('</head>', () => `${DEFAULT_ICON_LINK}</head>`),
    );
  }
  return files.length;
}

/**
 * Reads an answer's body, at most `limit` bytes (whatever its Content-Length says).
 * @param {Response} res
 * @param {number} limit
 */
async function readLimited(res, limit) {
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    // leaving the loop cancels the rest of the body
    if (size > limit) throw new Error(`the answer is larger than ${limit} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** @param {unknown} value */
const isSide = (value) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_SIDE;

/**
 * The style that puts the logo in the mark's place (`LogoMark`, `.brand-mark` in each site's globals.css, which gives
 * the box: `--brand-mark-height` and `--brand-mark-width`). The box has the logo's own proportions before the picture
 * arrives, so nothing moves; a small logo is not enlarged.
 * @param {BrandImage} logo
 */
function logoCss({ id, width, height }) {
  return `.brand-mark {
  width: auto;
  height: min(var(--brand-mark-height), calc(var(--brand-mark-width) * ${height} / ${width}), ${height}px);
  aspect-ratio: ${width} / ${height};
  background: url("/brand/${id}.png") center / contain no-repeat;
  print-color-adjust: exact;
}
.brand-mark > svg {
  display: none;
}
`;
}

/**
 * @param {{
 *   apiUrl?: string,
 *   refreshMs?: number,
 *   retryMs?: number,
 *   timeoutMs?: number,
 *   log?: (message: string) => void,
 * }} [options]
 *   apiUrl: the API's address as this server reaches it (`BRANDING_API_URL`); empty = the product's own look.
 *   refreshMs: how often the settings are read. retryMs: how soon again while no answer ever came (a deploy starts this
 *   server before the api is ready). timeoutMs: for each request.
 */
export function createServiceBranding({
  apiUrl = '',
  refreshMs = 60_000,
  retryMs = 10_000,
  timeoutMs = 5_000,
  log = (message) => console.warn(message),
} = {}) {
  /** @type {URL | null} */
  let api = null;
  if (apiUrl) {
    const url = URL.canParse(apiUrl) ? new URL(apiUrl) : null;
    if (url && /^https?:$/.test(url.protocol)) api = url;
    // a wrong setting must not take the site down
    else log('branding: BRANDING_API_URL is not an http(s) address; showing the built-in look');
  }

  /** @type {{ logo: BrandImage | null, favicon: BrandImage | null }} */
  let current = { logo: null, favicon: null };
  /** The images before the last change, for a page loaded just before it. */
  let previous = current;
  let css = '';
  let cssTag = '';
  let answered = false;
  let stopped = true;
  let lastProblem = '';
  /** @type {NodeJS.Timeout | undefined} */
  let timer;

  /** @param {string} pathname @param {number} limit */
  async function get(pathname, limit) {
    const res = await fetch(new URL(pathname, /** @type {URL} */ (api)), {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    return readLimited(res, limit);
  }

  /**
   * @param {unknown} value  `logo` or `favicon` of the answer
   * @param {BrandImage | null} known
   * @returns {Promise<BrandImage | null>}
   */
  async function imageOf(value, known) {
    if (value === null) return null;
    const { url, width, height } = /** @type {Record<string, unknown>} */ (value ?? {});
    const id = typeof url === 'string' ? IMAGE_URL.exec(url)?.[1] : undefined;
    if (!id || !isSide(width) || !isSide(height)) throw new Error('not an image of the API');
    const size = { width: Number(width), height: Number(height) };
    if (known?.id === id) return { ...known, ...size };
    const bytes = await get(`/v1/public/images/${id}.png`, MAX_IMAGE_BYTES);
    if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
    if (createHash('sha256').update(bytes).digest('hex') !== id)
      throw new Error('the content does not match its address');
    return { id, ...size, bytes };
  }

  /** Reads the settings once; what cannot be read or is not right keeps its last good value. */
  async function refresh() {
    if (!api) return;
    /** @type {string[]} */
    const problems = [];
    /** @param {string} what @param {unknown} err */
    const failed = (what, err) => {
      const cause =
        err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : '';
      problems.push(`${what}: ${err instanceof Error ? err.message : String(err)}${cause}`);
    };
    try {
      const settings = JSON.parse(
        (await get('/v1/public/settings', MAX_SETTINGS_BYTES)).toString('utf8'),
      );
      if (settings === null || typeof settings !== 'object') throw new Error('not the settings');
      const next = { ...current };
      for (const kind of /** @type {const} */ (['logo', 'favicon'])) {
        try {
          next[kind] = await imageOf(settings[kind], current[kind]);
        } catch (err) {
          failed(kind, err);
        }
      }
      if (next.logo?.id !== current.logo?.id || next.favicon?.id !== current.favicon?.id)
        previous = current;
      current = next;
      css = next.logo ? logoCss(next.logo) : '';
      cssTag = `"${createHash('sha256').update(css).digest('hex').slice(0, 32)}"`;
      answered ||= problems.length === 0;
    } catch (err) {
      failed('settings', err);
    }
    // once per kind of trouble, not once a minute
    const problem = problems.join('; ');
    if (problem && problem !== lastProblem)
      log(`branding: ${problem} (${api.origin}); keeping what is shown`);
    lastProblem = problem;
  }

  async function tick() {
    await refresh();
    if (stopped) return;
    timer = setTimeout(() => void tick(), answered ? refreshMs : Math.min(retryMs, refreshMs));
    timer.unref();
  }

  return {
    /** Starts reading the settings, now and then on the timer. */
    start() {
      if (!api || !stopped) return;
      stopped = false;
      void tick();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
    refresh,

    /**
     * The answer for an address under `/brand/`, or null: the export's own file is right (or there is none).
     * @param {string} pathname
     * @param {string} [ifNoneMatch]
     * @returns {BrandAnswer | null}
     */
    answer(pathname, ifNoneMatch) {
      if (pathname === BRAND_CSS_PATH) {
        if (!css) return null;
        // asked again with every page (a 304 of a few bytes), so a change shows at the next page load
        const headers = {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'no-cache',
          etag: cssTag,
        };
        return ifNoneMatch === cssTag
          ? { status: 304, headers, body: '' }
          : { status: 200, headers, body: css };
      }
      const id = /^\/brand\/([0-9a-f]{64})\.png$/.exec(pathname)?.[1];
      const image =
        id &&
        [current.logo, current.favicon, previous.logo, previous.favicon].find((i) => i?.id === id);
      if (!image) return null;
      return {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'cache-control': 'public, max-age=31536000, immutable',
        },
        body: image.bytes,
      };
    },

    /**
     * The page with the operator's tab icon instead of the product's.
     * @param {string} html
     */
    page(html) {
      const icon = current.favicon;
      if (!icon) return html;
      return html.replace(
        DEFAULT_ICON_LINK,
        `<link rel="icon" type="image/png" href="/brand/${icon.id}.png" data-brand-icon=""/>`,
      );
    },
  };
}
