// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileOriginsOf, followFilesOrigins } from '../../scripts/lib/files-origins.mjs';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/** ED-102: the pages' security policy follows the storage set in the operator console, without a restart. */
const OURS = 'https://files.example.com';
const NEW = 'https://acme-files.s3.ap-south-1.amazonaws.com';

const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

describe('serve-static: the files origins follow the operator console', () => {
  let root: string;
  let api: Server;
  let web: Server;
  let base: string;
  let answer: { status: number; body: unknown };
  let followed: ReturnType<typeof followFilesOrigins>;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    root = mkdtempSync(path.join(os.tmpdir(), 'serve-static-'));
    writeFileSync(path.join(root, 'index.html'), '<!doctype html><p>app</p>');
    answer = { status: 200, body: { file_origins: [OURS] } };
    api = createServer((_req, res) => {
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
    const proxy = await listen(api);
    followed = followFilesOrigins({ api: proxy, fixed: [OURS], production: true, everyMs: 10 });
    await followed.ready;
    web = createStaticServer({ root, proxy, filesOrigins: followed.current });
    base = await listen(web);
  });
  afterEach(async () => {
    followed.stop();
    await close(web);
    if (api.listening) await close(api);
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  /** The sources of one directive of the page's policy. */
  const sources = async (directive: string) => {
    const res = await fetch(base, { method: 'HEAD' });
    const policy = res.headers.get('content-security-policy')!;
    const found = policy.split('; ').find((d) => d.startsWith(`${directive} `));
    return found!.split(' ').slice(1);
  };
  const allows = async (origin: string) =>
    (await sources('img-src')).includes(origin) && (await sources('connect-src')).includes(origin);
  const oneMoreRound = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('before, during and after a switch', async () => {
    expect(await allows(OURS)).toBe(true);
    expect(await allows(NEW)).toBe(false);
    answer.body = { file_origins: [OURS, NEW] };
    await vi.waitFor(async () => expect(await allows(NEW)).toBe(true));
    expect(await allows(OURS)).toBe(true);
    // the server's own storage stays, whatever the api says
    answer.body = { file_origins: [] };
    await vi.waitFor(async () => expect(await allows(NEW)).toBe(false));
    expect(await allows(OURS)).toBe(true);
  });

  it('keeps the last list when the api does not know, fails or is down', async () => {
    answer.body = { file_origins: [OURS, NEW] };
    await vi.waitFor(async () => expect(await allows(NEW)).toBe(true));
    for (const next of [
      { status: 200, body: { file_origins: null } },
      { status: 200, body: { support_email: 'an@older.api' } },
      { status: 503, body: {} },
    ]) {
      answer = next;
      await oneMoreRound();
      expect(await allows(NEW), JSON.stringify(next)).toBe(true);
    }
    await close(api);
    await oneMoreRound();
    expect(await allows(NEW)).toBe(true);
    // said once, not in every round
    expect(vi.mocked(console.error).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('drops what is not a plain https origin', async () => {
    const hostile = [
      'https://x; script-src *',
      'https://x.example; script-src *',
      'https://*.example.com',
      'https://a.example/path',
      'https://user@a.example',
      'https://a.example https://b.example',
      "'unsafe-inline'",
      'http://a.example',
      'http://localhost:9000',
      'data:',
      '*',
      7,
      null,
    ];
    answer.body = { file_origins: [...hostile, NEW] };
    await vi.waitFor(async () => expect(await allows(NEW)).toBe(true));
    expect(followed.current()).toEqual([OURS, NEW]);
    expect(await sources('script-src').catch(() => [])).not.toContain('*');
    // the development storage only outside production
    const local = {
      file_origins: ['http://localhost:9000', 'http://127.0.0.1:9000', 'http://nas'],
    };
    expect(fileOriginsOf(local, true)).toEqual([]);
    expect(fileOriginsOf(local, false)).toEqual(['http://localhost:9000', 'http://127.0.0.1:9000']);
  });
});
