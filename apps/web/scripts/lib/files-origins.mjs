// @ts-check
/**
 * ED-102: the origins of signed file links follow the operator console. The security policy of a page must name the
 * storage its photos come from and its uploads go to; the storage can be changed in the console without a restart, so
 * the static server asks the api (`file_origins` of `GET /v1/public/settings`) at its start and every 20 seconds. A page
 * keeps the policy it was opened with; the api therefore names a new storage from the moment its draft is saved.
 *
 * The origins given at the start (WEB_FILES_ORIGIN) always stay. What the api answers goes into a header of every page,
 * so only a plain `https:` origin is taken (`http://localhost` outside production): no path, no wildcard, no second
 * directive. An api that does not answer, or answers `null` (it does not know yet), changes nothing.
 */
const EVERY_MS = 20_000;
const TIMEOUT_MS = 5_000;
/** The server's own, the one in use and the draft: more than this is not an answer of ours. */
const MOST = 10;

const PLAIN_HTTPS = /^https:\/\/([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*(:\d{1,5})?$/;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/**
 * The usable origins of an answer; null: it does not say.
 * @param {unknown} answer
 * @param {boolean} production
 * @returns {string[] | null}
 */
export function fileOriginsOf(answer, production) {
  const list = /** @type {{ file_origins?: unknown } | null} */ (answer)?.file_origins;
  if (!Array.isArray(list)) return null;
  return list
    .filter((v) => typeof v === 'string')
    .filter((v) => PLAIN_HTTPS.test(v) || (!production && LOCAL.test(v)))
    .slice(0, MOST);
}

/**
 * Keeps the list; `current` is read for every page.
 * @param {{ api: string, fixed: readonly string[], production?: boolean, everyMs?: number, timeoutMs?: number }} options
 */
export function followFilesOrigins({
  api,
  fixed,
  production = process.env.NODE_ENV === 'production',
  everyMs = EVERY_MS,
  timeoutMs = TIMEOUT_MS,
}) {
  let origins = [...new Set(fixed)];
  let failing = false;
  const url = new URL('/v1/public/settings', api);

  const read = async () => {
    try {
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      const next = fileOriginsOf(await res.json(), production);
      failing = false;
      if (!next) return;
      const all = [...new Set([...fixed, ...next])];
      if (all.join() !== origins.join()) {
        console.log(`files origins now: ${all.join(' ') || 'none'}`);
        origins = all;
      }
    } catch (err) {
      // once, not every 20 seconds while the api restarts
      if (!failing) {
        console.error(
          `the files origins could not be read from the api, the last ones stay: ${err instanceof Error ? err.message : err}`,
        );
      }
      failing = true;
    }
  };

  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  let stopped = false;
  const round = async () => {
    await read();
    if (stopped) return;
    timer = setTimeout(round, everyMs);
    timer.unref();
  };
  return {
    current: () => origins,
    /** The first read; the later ones follow by themselves. */
    ready: round(),
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
