import { describe, expect, it } from 'vitest';
import {
  createErrorReporter,
  envelopeUrl,
  parseDsn,
  parseStack,
  scrubText,
  scrubUrl,
} from './error-reporting.js';

// Made-up values built at run time (gitleaks runs over the history).
const KEY = Array.from({ length: 32 }, (_, i) => (i % 16).toString(16)).join('');
const DSN = `https://${KEY}@errors.example.test/7`;

function fakeFetch() {
  const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
  const fetch = (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url, body: init.body, headers: init.headers });
    return Promise.resolve({ ok: true });
  };
  return { calls, fetch };
}

interface SentEvent extends Record<string, unknown> {
  exception: { values: Array<{ type: string; value: string; stacktrace: { frames: unknown[] } }> };
}
const eventOf = (body: string) => JSON.parse(body.split('\n')[2]!) as SentEvent;

describe('parseDsn', () => {
  it('reads key, host, path and project', () => {
    expect(parseDsn(DSN)).toEqual({
      origin: 'https://errors.example.test',
      path: '',
      publicKey: KEY,
      projectId: '7',
    });
    const withPath = parseDsn(`https://${KEY}@errors.example.test:8443/glitch/tip/12`)!;
    expect(withPath).toMatchObject({
      origin: 'https://errors.example.test:8443',
      path: '/glitch/tip',
    });
    expect(envelopeUrl(withPath)).toBe(
      `https://errors.example.test:8443/glitch/tip/api/12/envelope/?sentry_key=${KEY}&sentry_version=7`,
    );
  });

  it('refuses what is not a DSN', () => {
    for (const bad of [
      undefined,
      '',
      '  ',
      'not a url',
      'https://errors.example.test/1',
      `ftp://${KEY}@h/1`,
    ]) {
      expect(parseDsn(bad)).toBeNull();
    }
  });
});

describe('scrubbing', () => {
  it('removes emails, credentials, tokens and card numbers, keeps uuids', () => {
    const jwt = ['eyJhbGciOi', 'eyJzdWIiOiIx', 'c2lnbmF0dXJl'].join('.');
    const hex = 'ab'.repeat(16);
    const b64 = 'Zx9'.repeat(12);
    const id = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';
    const text = `user pat.borrower@example.com failed, Authorization: Bearer abc.def token=${b64} password: hunter22 ${jwt} ${hex} card 4111 1111 1111 1111 tenant ${id}`;
    const out = scrubText(text);
    expect(out).not.toContain('pat.borrower');
    expect(out).toContain('[email]');
    expect(out).not.toContain('abc.def');
    expect(out).not.toContain('hunter22');
    expect(out).not.toContain(jwt);
    expect(out).not.toContain(hex);
    expect(out).not.toContain(b64);
    expect(out).not.toContain('4111 1111');
    expect(out).toContain(id);
  });

  it('strips query, fragment and credentials of URLs', () => {
    expect(scrubUrl('https://u:p@app.example.test/invitation?token=abc#x')).toBe(
      'https://app.example.test/invitation',
    );
  });
});

describe('parseStack', () => {
  it('reads V8 frames oldest first', () => {
    const frames = parseStack(
      'Error: boom\n    at inner (/app/dist/a.js:10:5)\n    at Object.outer (/app/node_modules/x/b.js:3:1)\n    at node:internal/process:1:1',
    );
    expect(frames.map((f) => f.function)).toEqual(['?', 'Object.outer', 'inner']);
    expect(frames[2]).toMatchObject({
      filename: '/app/dist/a.js',
      lineno: 10,
      colno: 5,
      in_app: true,
    });
    expect(frames[1]!.in_app).toBe(false);
  });

  it('reads Hermes / Safari frames', () => {
    const frames = parseStack(
      'render@http://10.0.0.2:8081/index.bundle?platform=android:120:30\nanonymous@app.js:1:2',
    );
    expect(frames[1]).toMatchObject({
      function: 'render',
      filename: 'http://10.0.0.2:8081/index.bundle',
      lineno: 120,
      colno: 30,
    });
  });
});

describe('createErrorReporter', () => {
  it('is off without a DSN and never calls fetch', () => {
    const { calls, fetch } = fakeFetch();
    for (const dsn of [undefined, '', 'nonsense']) {
      const r = createErrorReporter({ dsn, platform: 'node', fetch });
      expect(r.enabled).toBe(false);
      expect(r.captureException(new Error('x'))).toBeNull();
    }
    expect(calls).toHaveLength(0);
  });

  it('posts one envelope with the event, scrubbed tags and no personal data', async () => {
    const { calls, fetch } = fakeFetch();
    const r = createErrorReporter({
      dsn: DSN,
      platform: 'node',
      release: '0.8.5',
      environment: 'production',
      serverName: 'api',
      tags: { role: 'api' },
      fetch,
    });
    const err = new TypeError('cannot read x of pat@example.com');
    const id = r.captureException(err, {
      tags: { route: '/v1/assets/:id?x=1', request_id: 'r-1', empty: undefined },
    });
    await r.flush();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      `https://errors.example.test/api/7/envelope/?sentry_key=${KEY}&sentry_version=7`,
    );
    expect(calls[0]!.headers['content-type']).toBe('text/plain;charset=UTF-8');
    const [header, item] = calls[0]!.body.split('\n').map((l) => JSON.parse(l));
    expect(header.event_id).toBe(id);
    expect(item).toEqual({ type: 'event' });
    const event = eventOf(calls[0]!.body);
    expect(event).toMatchObject({
      event_id: id,
      platform: 'node',
      level: 'error',
      release: '0.8.5',
      environment: 'production',
      server_name: 'api',
      tags: { role: 'api', route: '/v1/assets/:id', request_id: 'r-1' },
    });
    expect(event.exception.values[0]!.type).toBe('TypeError');
    expect(event.exception.values[0]!.value).toBe('cannot read x of [email]');
    expect(event.exception.values[0]!.stacktrace.frames.length).toBeGreaterThan(0);
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('request');
    expect(calls[0]!.body).not.toContain('pat@example.com');
  });

  it('drops duplicates within a minute and limits events a minute', async () => {
    let t = 1_000_000;
    const { calls, fetch } = fakeFetch();
    const r = createErrorReporter({
      dsn: DSN,
      platform: 'node',
      fetch,
      maxPerMinute: 3,
      now: () => t,
    });
    expect(r.captureException(new Error('same'))).not.toBeNull();
    expect(r.captureException(new Error('same'))).toBeNull();
    expect(r.captureException(new Error('b'))).not.toBeNull();
    expect(r.captureException(new Error('c'))).not.toBeNull();
    expect(r.captureException(new Error('d'))).toBeNull();
    t += 61_000;
    expect(r.captureException(new Error('same'))).not.toBeNull();
    await r.flush();
    expect(calls).toHaveLength(4);
  });

  it('never throws: odd values, failing fetch, throwing fetch', async () => {
    const rejecting = createErrorReporter({
      dsn: DSN,
      platform: 'javascript',
      fetch: () => Promise.reject(new Error('offline')),
    });
    const throwing = createErrorReporter({
      dsn: DSN,
      platform: 'javascript',
      fetch: () => {
        throw new Error('sync');
      },
    });
    for (const r of [rejecting, throwing]) {
      for (const v of [null, undefined, 'text', 42, { message: 'obj' }, Object.create(null)]) {
        expect(() => r.captureException(v)).not.toThrow();
      }
      await expect(r.flush(50)).resolves.toBeUndefined();
    }
  });
});
