/**
 * What a scanner read or a person typed, as the code `GET /v1/scan/resolve` answers (M2-TAG-01, ED-39;
 * shared by the web's scan field and the phone's camera scanner, ED-45). A label's QR encodes
 * `<WEB_BASE_URL>/s/<label_code>` and its Code128 the asset tag; both forms work on any host, so a
 * label printed while the server had another address still scans.
 *
 * - a bare tag or label code stays as it is (trimmed);
 * - an `http(s)://` URL yields its last path segment, percent-decoded (`https://host/s/AB12CD34/` gives
 *   `AB12CD34`); query and fragment are ignored;
 * - text that only looks like a URL (`https://`) is kept as the code.
 */
export function extractScanCode(raw: string): string {
  const value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      const segments = new URL(value).pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1];
      if (last) return decodeURIComponent(last);
    } catch {
      // not a URL after all (or a broken %-escape): treat the text as the code
    }
  }
  return value;
}

/** A value worth sending to `scan/resolve`: 1-200 characters, no line breaks. */
export function isScannable(code: string): boolean {
  return code.length >= 1 && code.length <= 200 && !/[\r\n]/.test(code);
}
