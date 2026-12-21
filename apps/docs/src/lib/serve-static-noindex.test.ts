// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/** ED-104: a test server open on the internet (SEARCH_NOINDEX=true) must not turn up in a search engine. */
describe('the documentation site tells search engines not to list it only when told to', () => {
  let root: string;
  let server: Server | undefined;

  const start = async (noindex?: string) => {
    server = createStaticServer({ root, noindex });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'serve-static-noindex-'));
    writeFileSync(path.join(root, 'index.html'), '<p>index</p>');
    writeFileSync(path.join(root, '404.html'), '<p>404</p>');
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  it('true: on pages, unknown pages and missing files', async () => {
    const base = await start('true');
    for (const p of ['/', '/no-such-page', '/no-such-file.png']) {
      const res = await fetch(base + p);
      expect(res.headers.get('x-robots-tag'), p).toBe('noindex, nofollow');
      expect(res.headers.get('x-frame-options'), p).toBe('DENY');
    }
  });

  it.each([undefined, '', 'false'])('%s: the header is not sent', async (value) => {
    const res = await fetch(await start(value));
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });
});
