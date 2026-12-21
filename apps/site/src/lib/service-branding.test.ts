// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngOf, startFakeBrandingApi } from '../../../../scripts/lib/fake-branding-api.mjs';
import {
  applyExportIcon,
  BRAND_CSS_PATH,
  createServiceBranding,
  DEFAULT_ICON_LINK,
} from '../../../../scripts/lib/service-branding.mjs';

/** ED-103: the operator's logo and tab icon on the static sites; the API is never trusted and never waited for. */
const PAGE = `<html><head>${DEFAULT_ICON_LINK}</head><body></body></html>`;
const brandPath = (image: { url: string }) => image.url.replace('/v1/public/images/', '/brand/');

let api: Awaited<ReturnType<typeof startFakeBrandingApi>>;
let logs: string[];
const running: ReturnType<typeof createServiceBranding>[] = [];

function branding(options: Parameters<typeof createServiceBranding>[0] = {}) {
  const made = createServiceBranding({
    apiUrl: api.url,
    timeoutMs: 300,
    log: (m) => logs.push(m),
    ...options,
  });
  running.push(made);
  return made;
}
const logo = (rgb: [number, number, number] = [200, 0, 0]) =>
  api.image(pngOf(240, 160, rgb), 240, 160);
const icon = (rgb: [number, number, number] = [0, 0, 200]) => api.image(pngOf(96, 96, rgb), 96, 96);
const css = (b: ReturnType<typeof createServiceBranding>) =>
  b.answer(BRAND_CSS_PATH)?.body.toString() ?? null;

beforeEach(async () => {
  api = await startFakeBrandingApi();
  logs = [];
});
afterEach(async () => {
  for (const b of running.splice(0)) b.stop();
  await api.down();
});

describe('what the operator set', () => {
  it('a logo: the style names it with its proportions; the picture comes from this origin', async () => {
    const image = logo();
    api.state.settings.logo = image;
    const b = branding();
    await b.refresh();
    expect(css(b)).toContain(`url("${brandPath(image)}")`);
    expect(css(b)).toContain('aspect-ratio: 240 / 160');
    const picture = b.answer(brandPath(image));
    expect(picture?.headers['content-type']).toBe('image/png');
    expect(picture?.headers['cache-control']).toContain('immutable');
    expect(picture?.body).toEqual(api.state.images.get(image.url));
    // no icon was set: the product's stays
    expect(b.page(PAGE)).toBe(PAGE);
    expect(logs).toEqual([]);
  });

  it('an icon: one link, to an address that names the content', async () => {
    const image = icon();
    api.state.settings.favicon = image;
    const b = branding();
    await b.refresh();
    const html = b.page(PAGE);
    expect(html.match(/rel="icon"/g)).toHaveLength(1);
    expect(html).toContain(`type="image/png" href="${brandPath(image)}"`);
    expect(b.answer(brandPath(image))?.status).toBe(200);
    expect(css(b)).toBeNull();
  });

  it('a change shows; the picture before it still answers; then back to the default', async () => {
    const first = logo();
    const second = logo([0, 200, 0]);
    const b = branding();
    api.state.settings.logo = first;
    await b.refresh();
    const tag = b.answer(BRAND_CSS_PATH)?.headers.etag;
    expect(b.answer(BRAND_CSS_PATH, tag)?.status).toBe(304);
    api.state.settings.logo = second;
    await b.refresh();
    expect(css(b)).toContain(brandPath(second));
    expect(b.answer(BRAND_CSS_PATH, tag)?.status).toBe(200);
    expect(b.answer(brandPath(first))?.status).toBe(200);
    api.state.settings.logo = null;
    await b.refresh();
    expect(css(b)).toBeNull();
  });

  it('a picture already in memory is not fetched again', async () => {
    api.state.settings.logo = logo();
    const b = branding();
    await b.refresh();
    await b.refresh();
    expect(api.state.requests.filter((r) => r.includes('/images/'))).toHaveLength(1);
  });
});

describe('the API is away, slow or hostile', () => {
  it('no address: off, nothing is asked', async () => {
    const b = branding({ apiUrl: '' });
    b.start();
    await b.refresh();
    expect(css(b)).toBeNull();
    expect(b.page(PAGE)).toBe(PAGE);
    expect(api.state.requests).toEqual([]);
  });

  it.each(['not an address', 'file:///etc/passwd'])(
    'a wrong address (%s) is off, not a crash',
    (apiUrl) => {
      expect(css(branding({ apiUrl }))).toBeNull();
      expect(logs).toHaveLength(1);
    },
  );

  it('down at the start: the built-in look, one log line, and soon the logo once it is up', async () => {
    api.state.settings.logo = logo();
    await api.down();
    const b = branding({ refreshMs: 60_000, retryMs: 20 });
    b.start();
    await vi.waitFor(() => expect(logs).toHaveLength(1));
    expect(css(b)).toBeNull();
    await new Promise((r) => setTimeout(r, 100));
    expect(logs).toHaveLength(1);
    await api.up();
    await vi.waitFor(() => expect(css(b)).not.toBeNull());
  });

  it('down later: the last logo and icon stay', async () => {
    api.state.settings.logo = logo();
    const favicon = icon();
    api.state.settings.favicon = favicon;
    const b = branding();
    await b.refresh();
    const before = css(b);
    await api.down();
    await b.refresh();
    expect(css(b)).toBe(before);
    expect(b.page(PAGE)).toContain(brandPath(favicon));
    expect(logs).toHaveLength(1);
  });

  it('slow: given up after the time limit; answers meanwhile come at once', async () => {
    api.state.handler = () => true; // never answers
    const b = branding({ timeoutMs: 100 });
    const reading = b.refresh();
    expect(css(b)).toBeNull();
    await reading;
    expect(logs[0]).toContain('settings');
  });

  it('asks at most once per interval, whatever the visitors do', async () => {
    const b = branding({ refreshMs: 60_000 });
    b.start();
    await vi.waitFor(() => expect(api.state.requests).toHaveLength(1));
    for (let i = 0; i < 50; i += 1) {
      b.answer(BRAND_CSS_PATH);
      b.page(PAGE);
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(api.state.requests).toHaveLength(1);
  });

  it('refuses anything but one of the API images, and keeps the last good logo', async () => {
    const good = logo();
    api.state.settings.logo = good;
    const b = branding();
    await b.refresh();
    const before = css(b);
    const id = 'a'.repeat(64);
    for (const bad of [
      undefined,
      'x',
      {},
      { ...good, url: `https://evil.test/v1/public/images/${id}.png` },
      { ...good, url: `//evil.test/v1/public/images/${id}.png` },
      { ...good, url: `/v1/public/images/../../operator/${id}.png` },
      { ...good, url: `/v1/public/images/${id}.svg` },
      { ...good, url: `/v1/public/images/${id}.png\n` },
      { ...good, width: 0 },
      { ...good, height: -1 },
      { ...good, width: 1e9 },
      { ...good, width: '1px;} body{display:none' },
      // not there
      { ...good, url: `/v1/public/images/${id}.png` },
    ]) {
      api.state.settings.logo = bad;
      await b.refresh();
      expect(css(b), JSON.stringify(bad)).toBe(before);
    }
  });

  it('refuses a picture that is not a PNG, not what its address says, or too large', async () => {
    const b = branding();
    const svg = api.image(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 10, 10);
    const large = api.image(
      Buffer.concat([pngOf(1, 1, [0, 0, 0]), Buffer.alloc(600 * 1024)]),
      10,
      10,
    );
    const other = logo();
    const swapped = { ...other, url: other.url.replace(/[0-9a-f]{64}/, 'b'.repeat(64)) };
    api.state.images.set(swapped.url, pngOf(2, 2, [9, 9, 9]));
    for (const [image, why] of [
      [svg, 'not a PNG'],
      [large, 'larger than'],
      [swapped, 'does not match'],
    ] as const) {
      api.state.settings.logo = image;
      await b.refresh();
      expect(css(b)).toBeNull();
      expect(logs.at(-1)).toContain(why);
    }
  });

  it('refuses answers that are not the settings: an error, a redirect, too long, not JSON', async () => {
    api.state.settings.logo = logo();
    const b = branding();
    await b.refresh();
    const before = css(b);
    const evil = `{"logo":null,"favicon":null,"x":"${'x'.repeat(20 * 1024)}"}`;
    for (const [status, headers, body] of [
      [500, {}, '{"logo":null,"favicon":null}'],
      [302, { location: `${api.url}/elsewhere` }, ''],
      [200, {}, evil],
      [200, {}, '<html>'],
      [200, {}, 'null'],
    ] as const) {
      api.state.handler = (_req, res) => {
        res.writeHead(status, headers).end(body);
        return true;
      };
      await b.refresh();
      expect(css(b), `${status} ${body.slice(0, 20)}`).toBe(before);
    }
    expect(api.state.requests).not.toContain('/elsewhere');
  });
});

describe('the icon link of an export', () => {
  it('is written once into every page, also in folders', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'export-icon-'));
    try {
      const file = path.join(dir, 'index.html');
      writeFileSync(file, '<html><head><title>$& x</title></head><body></body></html>');
      expect(applyExportIcon(dir)).toBe(1);
      applyExportIcon(dir);
      expect(readFileSync(file, 'utf8')).toBe(
        `<html><head><title>$& x</title>${DEFAULT_ICON_LINK}</head><body></body></html>`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
