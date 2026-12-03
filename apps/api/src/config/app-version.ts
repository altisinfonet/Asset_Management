/** `a.b.c` with numbers only: the app versions the server compares (ED-56). */
export const APP_VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;

/** `version` >= `minimum`, numerically (`0.10.0` > `0.9.9`). */
export function versionAtLeast(version: string, minimum: string): boolean {
  const a = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = minimum.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}
