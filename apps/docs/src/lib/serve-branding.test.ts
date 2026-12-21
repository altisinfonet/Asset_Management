// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pngOf, startFakeBrandingApi } from '../../../../scripts/lib/fake-branding-api.mjs';
import {
  createServiceBranding,
  DEFAULT_ICON_LINK,
} from '../../../../scripts/lib/service-branding.mjs';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/** ED-103: the documentation site's server puts the operator's logo and tab icon into what it serves. */
let root: string;
let api: Awaited<ReturnType<typeof startFakeBrandingApi>>;
let server: ReturnType<typeof createStaticServer>;
let base: string;

beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'docs-branding-'));
  mkdirSync(path.join(root, 'brand'));
  for (const name of ['index', '404'])
    writeFileSync(
      path.join(root, `${name}.html`),
      `<html><head>${DEFAULT_ICON_LINK}</head></html>`,
    );
  writeFileSync(path.join(root, 'brand', 'brand.css'), '/* default */');
  api = await startFakeBrandingApi();
  server = createStaticServer({
    root,
    branding: createServiceBranding({ apiUrl: api.url, refreshMs: 20, log: () => undefined }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await api.down();
  rmSync(root, { recursive: true, force: true });
});
const text = async (p: string) => (await fetch(base + p)).text();

it('the export as it is, then the logo and the icon, also on the 404 page, then the default again', async () => {
  expect(await text('/brand/brand.css')).toBe('/* default */');
  expect(await text('/')).toContain(DEFAULT_ICON_LINK);

  const logo = api.image(pngOf(240, 160, [200, 0, 0]), 240, 160);
  const favicon = api.image(pngOf(96, 96, [0, 0, 200]), 96, 96);
  Object.assign(api.state.settings, { logo, favicon });
  const address = (image: { url: string }) => image.url.replace('/v1/public/images/', '/brand/');
  await vi.waitFor(async () => expect(await text('/brand/brand.css')).toContain(address(logo)));
  for (const page of ['/', '/no-such-page/']) {
    expect(await text(page)).toContain(`href="${address(favicon)}"`);
    expect(await text(page)).not.toContain(DEFAULT_ICON_LINK);
  }

  const picture = await fetch(base + address(logo));
  expect(picture.headers.get('content-type')).toBe('image/png');
  expect(picture.headers.get('x-content-type-options')).toBe('nosniff');
  expect(picture.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(Buffer.from(await picture.arrayBuffer())).toEqual(api.state.images.get(logo.url));
  const style = await fetch(`${base}/brand/brand.css`);
  expect(style.headers.get('content-type')).toBe('text/css; charset=utf-8');
  expect(style.headers.get('cache-control')).toBe('no-cache');
  const again = await fetch(`${base}/brand/brand.css`, {
    headers: { 'if-none-match': style.headers.get('etag') ?? '' },
  });
  expect(again.status).toBe(304);

  // another picture's address is not a way to the API
  expect((await fetch(`${base}/brand/${'a'.repeat(64)}.png`)).status).toBe(404);

  Object.assign(api.state.settings, { logo: null, favicon: null });
  await vi.waitFor(async () => expect(await text('/brand/brand.css')).toBe('/* default */'));
  expect(await text('/')).toContain(DEFAULT_ICON_LINK);
});
