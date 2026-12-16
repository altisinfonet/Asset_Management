// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyExportCsp,
  inlineScriptHashes,
  pageCsp,
  parseCsp,
  readCspMeta,
  withCspMeta,
} from '../../../../scripts/lib/export-csp.mjs';

/**
 * SR-16 (AUDIT B.119): the script policy of the static exports. Each page names its own inline scripts by their
 * SHA-256 hash in a meta tag written after `next build`; the static servers copy it into the header.
 */
const sha = (text: string) =>
  `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

const PAGE = [
  '<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>',
  '<script src="/_next/static/chunks/a.js" async=""></script>',
  '<script>(function(){try{document.documentElement.dataset.theme="dark"}catch(e){}})()</script>',
  '</head><body><p>x</p>',
  '<script>self.__next_f.push([1,"é \\u003c/script>"])</script>',
  '<script type="application/ld+json">{"@type":"Organization"}</script>',
  '<script type="module">import("/x.js")</script>',
  '<script></script>',
  '<script>(function(){try{document.documentElement.dataset.theme="dark"}catch(e){}})()</script>',
  '</body></html>',
].join('');

describe('inline script hashes', () => {
  it('hash every inline script the browser runs, as written, once each, in page order', () => {
    expect(inlineScriptHashes(PAGE)).toEqual([
      sha('(function(){try{document.documentElement.dataset.theme="dark"}catch(e){}})()'),
      // UTF-8, no entity decoding: a script is raw text
      sha('self.__next_f.push([1,"é \\u003c/script>"])'),
      sha('import("/x.js")'),
    ]);
  });

  it('leave out scripts with a src, data blocks (JSON-LD) and empty scripts', () => {
    const hashes = inlineScriptHashes(PAGE);
    expect(hashes).not.toContain(sha('{"@type":"Organization"}'));
    expect(hashes).not.toContain(sha(''));
  });
});

describe('the meta tag', () => {
  it('goes right after <meta charset>, before any script, and replaces an earlier one', () => {
    const once = withCspMeta(PAGE, "script-src 'self'");
    expect(once.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(
      once.indexOf('<script'),
    );
    expect(
      once.startsWith('<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/><meta'),
    ).toBe(true);
    const twice = withCspMeta(once, "script-src 'none'");
    expect(twice.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(readCspMeta(twice)).toBe("script-src 'none'");
  });

  it('refuses a policy that would break out of the attribute', () => {
    expect(() => withCspMeta(PAGE, 'script-src "x"')).toThrow();
  });

  it('is written into every page of an export, with that page own hashes (idempotent)', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'export-csp-'));
    try {
      mkdirSync(path.join(dir, 'a'));
      writeFileSync(path.join(dir, 'index.html'), PAGE);
      writeFileSync(
        path.join(dir, 'a', 'index.html'),
        '<!DOCTYPE html><html><head><meta charSet="utf-8"/></head><body><script>other()</script></body></html>',
      );
      const directives: Array<[string, string[]]> = [['script-src', ["'self'"]]];
      expect(applyExportCsp(dir, directives)).toEqual({ pages: 2, inlineScripts: 4 });
      expect(applyExportCsp(dir, directives)).toEqual({ pages: 2, inlineScripts: 4 });
      const a = readCspMeta(readFileSync(path.join(dir, 'a', 'index.html'), 'utf8'));
      expect(a).toBe(`script-src 'self' ${sha('other()')}`);
      const root = readCspMeta(readFileSync(path.join(dir, 'index.html'), 'utf8'));
      expect(root?.split(' ').filter((s) => s.startsWith("'sha256-"))).toHaveLength(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never carries what only a header can (frame-ancestors, report-uri)', () => {
    expect(() =>
      applyExportCsp(os.tmpdir(), [
        ['script-src', ["'self'"]],
        ['frame-ancestors', ["'none'"]],
      ]),
    ).toThrow(/frame-ancestors/);
  });
});

describe('the header of one response', () => {
  const header = "default-src 'none'; img-src 'self'; frame-ancestors 'none'";

  it("adds the page's own directives after default-src", () => {
    const page = withCspMeta(
      PAGE,
      "script-src 'self' 'sha256-x'; connect-src 'self' https://api.example",
    );
    expect(pageCsp(header, page)).toBe(
      "default-src 'none'; script-src 'self' 'sha256-x'; connect-src 'self' https://api.example; img-src 'self'; frame-ancestors 'none'",
    );
  });

  it('never lets the page loosen a directive the header sets', () => {
    const page = withCspMeta(PAGE, "script-src 'self'; img-src *");
    expect(parseCsp(pageCsp(header, page))).toContainEqual(['img-src', ["'self'"]]);
  });

  it('a page without its meta tag runs no script; another file gets the fallback without hashes', () => {
    expect(pageCsp(header, PAGE, [['script-src', ["'self'"]]])).toBe(header);
    expect(pageCsp(header, null, [['script-src', ["'self'"]]])).toBe(
      "default-src 'none'; script-src 'self'; img-src 'self'; frame-ancestors 'none'",
    );
  });
});
