// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EDGE_CSP, EDGE_SECURITY_HEADERS } from '../../scripts/lib/security-headers.mjs';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * SR-11 (security review 2026-12, ED-65): the web app must never be framed by another site. The edge header
 * set is written down once and the local static server (what the e2e suites run against) sends it.
 */
describe('edge security headers (SR-11)', () => {
  it('forbid framing and the risky defaults, and keep the camera for scanning', () => {
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
    expect(EDGE_CSP).toContain("object-src 'none'");
    expect(EDGE_CSP).toContain("base-uri 'none'");
    expect(EDGE_SECURITY_HEADERS['x-frame-options']).toBe('DENY');
    expect(EDGE_SECURITY_HEADERS['x-content-type-options']).toBe('nosniff');
    expect(EDGE_SECURITY_HEADERS['permissions-policy']).toContain('camera=(self)');
  });

  it("let Razorpay Checkout work (ED-79): its payment frame, and its popups' opener", () => {
    const policy = EDGE_SECURITY_HEADERS['permissions-policy'];
    expect(policy).toContain('payment=(self "https://api.razorpay.com"');
    expect(policy).not.toContain('payment=()');
    // the rest stays off
    expect(policy).toContain('microphone=()');
    expect(policy).toContain('geolocation=()');
    expect(EDGE_SECURITY_HEADERS['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    // still no framing of the app itself
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
  });

  it("let PayU's hosted checkout work (ED-85): the form POST to PayU's hosts", () => {
    expect(EDGE_CSP).toContain('https://*.payu.in');
    // no other site and no bare wildcard
    const formAction = EDGE_CSP.split('; ').find((d) => d.startsWith('form-action'));
    expect(formAction).toBe(
      "form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://*.payu.in",
    );
  });

  it("let Paddle's overlay checkout pay (ED-89): its frames may use the Payment Request API", () => {
    const policy = EDGE_SECURITY_HEADERS['permissions-policy'];
    expect(policy).toContain('"https://buy.paddle.com" "https://sandbox-buy.paddle.com"');
    // no script policy yet (SR-16): nothing that would block Paddle.js, and still no framing of the app
    expect(EDGE_CSP).not.toContain('script-src');
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
  });

  it("let Cashfree's subscription checkout open (ED-85): its form posts to Cashfree only", () => {
    expect(EDGE_CSP).toContain('https://sandbox.cashfree.com https://api.cashfree.com');
  });

  describe('the static server', () => {
    let root: string;
    let server: ReturnType<typeof createStaticServer>;
    let base: string;
    beforeAll(async () => {
      root = mkdtempSync(path.join(os.tmpdir(), 'edge-headers-'));
      mkdirSync(path.join(root, 'assets'), { recursive: true });
      writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>x</title>');
      writeFileSync(path.join(root, '404.html'), '<!doctype html><title>404</title>');
      server = createStaticServer({ root });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      await new Promise<void>((r) => server.close(() => r()));
      rmSync(root, { recursive: true, force: true });
    });

    it('sends them on the page and on the SPA fallback', async () => {
      for (const url of ['/', '/assets/view?id=1']) {
        const res = await fetch(`${base}${url}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('x-frame-options')).toBe('DENY');
        expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      }
    });
  });
});
