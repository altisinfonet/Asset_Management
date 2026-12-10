// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hasNestedSegmentFiles,
  segmentPrefetchNestedPath,
} from '../../scripts/lib/segment-prefetch.mjs';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * ADR-0002 "Segment prefetch files": the client asks for `<route>/__next.<seg1>.<seg2>...<segN>.txt`, the Windows
 * export writes `<route>/__next.<seg1>/<seg2>/.../<segN>.txt`. The mapping is the one rule every static edge copies.
 */
describe('segmentPrefetchNestedPath', () => {
  it('maps a flat name to the nested file (route group key, dynamic marker, page)', () => {
    expect(
      segmentPrefetchNestedPath(
        '/settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt',
      ),
    ).toBe('/settings/fields/__next.!KGFwcCk/settings/$d$section/__PAGE__.txt');
    expect(segmentPrefetchNestedPath('/assets/__next.!KGFwcCk.assets.__PAGE__.txt')).toBe(
      '/assets/__next.!KGFwcCk/assets/__PAGE__.txt',
    );
  });

  it('maps a two-segment name and the root route', () => {
    expect(segmentPrefetchNestedPath('/login/__next.login.__PAGE__.txt')).toBe(
      '/login/__next.login/__PAGE__.txt',
    );
    expect(segmentPrefetchNestedPath('/__next.!KGFwcCk.__PAGE__.txt')).toBe(
      '/__next.!KGFwcCk/__PAGE__.txt',
    );
  });

  it('keeps parentheses, @slots and deep segment lists', () => {
    expect(segmentPrefetchNestedPath('/a/b/__next.(app).x.@slot.$d$id.__PAGE__.txt')).toBe(
      '/a/b/__next.(app)/x/@slot/$d$id/__PAGE__.txt',
    );
  });

  it('maps a nested route directory', () => {
    expect(segmentPrefetchNestedPath('/assets/view/__next.a.b.txt')).toBe(
      '/assets/view/__next.a/b.txt',
    );
  });

  it('leaves one-segment names (already flat) and other files alone', () => {
    for (const p of [
      '/assets/__next._tree.txt',
      '/assets/__next._full.txt',
      '/assets/index.txt',
      '/assets/view/index.html',
      '/_next/static/chunks/a.b.c.js',
      '/assets/next.a.b.txt',
      '/assets/__next.a.b.json',
      '/assets/__next..txt',
      '/assets/__next.a..b.txt',
      '/assets/__next.a.b.',
      '/assets/__next.a.b.txt/',
      '/',
      '',
    ]) {
      expect(segmentPrefetchNestedPath(p), p).toBeNull();
    }
  });

  it('refuses path traversal and unsafe characters', () => {
    for (const p of [
      '/../__next.a.b.txt',
      '/assets/../__next.a.b.txt',
      '/assets/../../etc/__next.a.b.txt',
      '/assets/./__next.a.b.txt',
      '/assets\\..\\__next.a.b.txt',
      '/assets/__next.a.b.txt\0',
      '/assets/__next.a/../b.txt',
      'assets/__next.a.b.txt',
    ]) {
      expect(segmentPrefetchNestedPath(p), JSON.stringify(p)).toBeNull();
    }
  });
});

describe('hasNestedSegmentFiles', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'segment-layout-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is true for the Windows layout and false for a flat (Linux) export or no export', () => {
    expect(hasNestedSegmentFiles(path.join(dir, 'missing'))).toBe(false);

    mkdirSync(path.join(dir, 'assets'), { recursive: true });
    writeFileSync(path.join(dir, 'assets', '__next.!KGFwcCk.assets.__PAGE__.txt'), 'x');
    writeFileSync(path.join(dir, 'assets', '__next._tree.txt'), 'x');
    expect(hasNestedSegmentFiles(dir)).toBe(false);

    mkdirSync(path.join(dir, 'assets', 'view', '__next.!KGFwcCk', 'assets'), { recursive: true });
    expect(hasNestedSegmentFiles(dir)).toBe(true);
  });
});

describe('serve-static serves a flat segment-prefetch request from a nested export', () => {
  let root: string;
  let server: Server;

  const write = (rel: string, body: string) => {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  };

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'segment-prefetch-'));
    write('404.html', '<!doctype html><p>not found</p>');
    write('settings/fields/index.html', '<!doctype html><p>fields</p>');
    write('settings/fields/__next._tree.txt', 'tree');
    write('settings/fields/__next.!KGFwcCk/settings/$d$section/__PAGE__.txt', 'nested-page');
    // a flat file wins over a nested one (an export that is already flat)
    write('assets/__next.!KGFwcCk.assets.__PAGE__.txt', 'flat-page');
    write('assets/__next.!KGFwcCk/assets/__PAGE__.txt', 'nested-page');
    write('secret.txt', 'outside the route');
    server = createStaticServer({ root });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  const get = (p: string) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${p}`, {
      headers: { 'next-router-prefetch': '1' },
    });

  it('answers the flat name with the nested file, text/plain, query string ignored', async () => {
    const res = await get(
      '/settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt?_rsc=u4oQafle7xZjMOsK',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(await res.text()).toBe('nested-page');
  });

  it('also works with the dollar signs percent-encoded', async () => {
    const res = await get(
      '/settings/fields/__next.!KGFwcCk.settings.%24d%24section.__PAGE__.txt?_rsc=x',
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('nested-page');
  });

  it('serves a flat file as is when the export is already flat', async () => {
    const res = await get('/assets/__next.!KGFwcCk.assets.__PAGE__.txt');
    expect(await res.text()).toBe('flat-page');
  });

  it('a missing segment file is still a real 404 (no SPA fallback)', async () => {
    const res = await get('/settings/fields/__next.!KGFwcCk.settings.nope.__PAGE__.txt');
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });

  it('never leaves the export root', async () => {
    for (const p of [
      '/settings/fields/..%2f..%2f__next.secret.x.txt',
      '/settings/%2e%2e/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt',
      '/settings/fields/__next.!KGFwcCk.%2e%2e.%2e%2e.secret.txt',
    ]) {
      const res = await get(p);
      expect(res.status, p).not.toBe(200);
    }
  });
});
