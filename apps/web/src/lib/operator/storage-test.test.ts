import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { runBrowserStep, takeResume, waitForPolicy } from './storage-test';

/** ED-102: a page keeps the security policy it was opened with, so it must be loaded again before the browser's step. */
const NEW = 'https://acme-files.s3.ap-south-1.amazonaws.com';
const here = () => true;

describe('waiting for the policy of the page', () => {
  let policies: Array<string | null>;
  let asked: number;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    window.sessionStorage.clear();
    asked = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        expect(init).toMatchObject({ method: 'HEAD', cache: 'no-store' });
        asked += 1;
        const policy = policies.length > 1 ? policies.shift() : policies[0];
        return new Response(null, {
          headers: policy ? { 'content-security-policy': policy } : {},
        });
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const policy = (...origins: string[]) =>
    `default-src 'none'; img-src 'self' ${NEW}; connect-src ${["'self'", ...origins].join(' ')}`;

  it('asks until pages may reach the new address, then has the page loaded again, once', async () => {
    // the address in another directive is not enough
    policies = [policy(), policy(), policy(NEW)];
    const ready = waitForPolicy(NEW, here);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await ready).toBe('reload');
    expect(asked).toBe(3);

    // the page that was loaded again: goes on by itself, once, and needs no other reload
    expect(takeResume('https://another.example')).toBe(false);
    policies = [policy(NEW)];
    expect(await waitForPolicy(NEW, here)).toBe('reload');
    expect(takeResume(NEW)).toBe(true);
    expect(takeResume(NEW)).toBe(false);
    expect(await waitForPolicy(NEW, here)).toBe('run');
  });

  it('runs at once where no policy is sent', async () => {
    policies = [null];
    expect(await waitForPolicy('https://dev.example', here)).toBe('run');
  });

  it('gives up after 2 minutes, and stops when the operator leaves', async () => {
    policies = [policy()];
    const late = waitForPolicy('https://late.example', here);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(await late).toBe('late');

    let shown = true;
    const left = waitForPolicy('https://late.example', () => shown);
    shown = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await left).toBe('left');
    expect(window.sessionStorage).toHaveLength(0);
  });

  it('does not go on by itself after an old mark', async () => {
    policies = [policy('https://old.example')];
    await waitForPolicy('https://old.example', here);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(takeResume('https://old.example')).toBe(false);
  });
});

describe('the test file', () => {
  const url = 'https://bucket.example/test.txt';
  const test = { upload_url: url, upload_headers: {}, download_url: url, content: 'hello' };
  const answers = (put: () => Response, get: () => Response) =>
    server.use(http.put(url, put), http.get(url, get));

  it('is uploaded and read back, or says which of the two failed', async () => {
    const ok = () => new HttpResponse(null);
    answers(ok, () => HttpResponse.text('hello'));
    expect(await runBrowserStep(test)).toBe('ok');
    answers(ok, () => HttpResponse.text('something else'));
    expect(await runBrowserStep(test)).toBe('download-failed');
    answers(ok, () => HttpResponse.error());
    expect(await runBrowserStep(test)).toBe('download-failed');
    answers(() => HttpResponse.error(), ok);
    expect(await runBrowserStep(test)).toBe('upload-failed');
    answers(() => new HttpResponse(null, { status: 403 }), ok);
    expect(await runBrowserStep(test)).toBe('upload-failed');
  });
});
