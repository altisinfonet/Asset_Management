import type { StorageBrowserTest } from './settings';

/**
 * The browser's step of the storage test (ED-102): only a real upload and download prove the bucket's CORS rule.
 *
 * This page has a problem of its own: its security policy names the storage addresses allowed when it was OPENED, and
 * the address of a draft saved a minute ago is not among them. The web server learns it from the api within about 20
 * seconds. So the page asks for its own headers until the policy names the address, loads itself again under the new
 * policy, and then runs the test by itself.
 */
const RESUME_KEY = 'assettracker.storage-test';
const WAIT_MS = 2 * 60_000;
const ASK_EVERY_MS = 3_000;
/** A reload takes seconds: an older mark belongs to a visit that is over. */
const RESUME_WITHIN_MS = 60_000;

/** Addresses in the policy this very page was opened with, as far as we know. */
const allowedHere = new Set<string>();

/** Whether the policy that pages get NOW names the origin; null: nothing here limits it (a development server). */
async function policyNames(origin: string): Promise<boolean | null> {
  const res = await fetch(window.location.href, { method: 'HEAD', cache: 'no-store' });
  const policy = res.headers.get('content-security-policy') ?? '';
  const connect = policy
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([name]) => name === 'connect-src');
  return connect ? connect.includes(origin) : null;
}

export type Ready = 'run' | 'reload' | 'late' | 'left';

/**
 * Waits until pages may reach `origin`. `run`: this one can; `reload`: the next one can ({@link takeResume} there says
 * so); `late`: the web server did not follow within 2 minutes; `left`: the operator went elsewhere (`here` is false).
 */
export async function waitForPolicy(origin: string, here: () => boolean): Promise<Ready> {
  if (allowedHere.has(origin)) return 'run';
  const until = Date.now() + WAIT_MS;
  for (;;) {
    // a web server that restarts just now is asked again
    const names = await policyNames(origin).catch(() => false);
    if (!here()) return 'left';
    if (names === null) return 'run';
    if (names) {
      try {
        window.sessionStorage.setItem(RESUME_KEY, JSON.stringify({ origin, at: Date.now() }));
        return 'reload';
      } catch {
        // no storage in this browser: the test runs here, and says so if the policy is in the way
        return 'run';
      }
    }
    if (Date.now() > until) return 'late';
    await new Promise((resolve) => setTimeout(resolve, ASK_EVERY_MS));
    if (!here()) return 'left';
  }
}

/** True once, on the page that loaded itself again for the test of `origin`. */
export function takeResume(origin: string): boolean {
  try {
    const mark = JSON.parse(window.sessionStorage.getItem(RESUME_KEY) ?? 'null') as {
      origin?: string;
      at?: number;
    } | null;
    window.sessionStorage.removeItem(RESUME_KEY);
    if (mark?.origin !== origin || Date.now() - Number(mark.at) > RESUME_WITHIN_MS) return false;
    allowedHere.add(origin);
    return true;
  } catch {
    return false;
  }
}

export type BrowserResult = 'ok' | 'upload-failed' | 'download-failed';

/** Uploads and reads back the test file. A missing CORS rule makes the browser refuse without saying why. */
export async function runBrowserStep(test: StorageBrowserTest): Promise<BrowserResult> {
  const upload = await fetch(test.upload_url, {
    method: 'PUT',
    headers: test.upload_headers,
    body: test.content,
  }).catch(() => null);
  if (!upload?.ok) return 'upload-failed';
  const read = await fetch(test.download_url, { cache: 'no-store' })
    .then((res) => (res.ok ? res.text() : null))
    .catch(() => null);
  return read === test.content ? 'ok' : 'download-failed';
}
