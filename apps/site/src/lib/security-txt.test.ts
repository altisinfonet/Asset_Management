// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteConfig, siteUrl } from '@site/config';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * RFC 9116 (AUDIT B.166): `public/.well-known/security.txt` is a plain file of the export, so it cannot read
 * site.config.ts: this test keeps the two together. It fails once the `Expires` date has passed: set a new one.
 */
const FILE = path.resolve(import.meta.dirname, '../../public/.well-known/security.txt');

describe('security.txt', () => {
  it('names the security mailbox, the Security page and an expiry date in the future', () => {
    const fields = Object.fromEntries(
      readFileSync(FILE, 'utf8')
        .split('\n')
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]),
    );
    expect(fields).toMatchObject({
      Contact: `mailto:${siteConfig.securityEmail}`,
      'Preferred-Languages': 'en',
      Canonical: `${siteUrl}/.well-known/security.txt`,
      Policy: `${siteUrl}/security/`,
    });
    expect(Date.parse(fields.Expires ?? '')).toBeGreaterThan(Date.now());
  });

  it('is served by the static server although its folder starts with a dot', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'site-wellknown-'));
    mkdirSync(path.join(root, '.well-known'));
    copyFileSync(FILE, path.join(root, '.well-known', 'security.txt'));
    writeFileSync(path.join(root, '404.html'), '<p>404</p>');
    const server = createStaticServer({ root });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/.well-known/security.txt`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await res.text()).toBe(readFileSync(FILE, 'utf8'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    }
  });
});
