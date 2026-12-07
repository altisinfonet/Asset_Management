/**
 * Paths that carry a bearer secret in a segment (SR-07, ED-65): an invitation link
 * (`GET /v1/auth/invitations/{token}`) and the local storage driver's signed file links
 * (`GET|PUT /v1/files/{token}`). The secret is replaced before the path reaches a log line, a trace span
 * name or an error log; the query string is kept. No imports: used by logging, observability and the
 * problem filter alike.
 */
const SECRET_PATHS = [
  /^(\/v1\/auth\/invitations\/)(?!accept(?:[/?]|$))[^/?]+/,
  /^(\/v1\/files\/)[^/?]+/,
];

export function maskSecretPath(url: string): string {
  for (const re of SECRET_PATHS) {
    if (re.test(url)) return url.replace(re, '$1[REDACTED]');
  }
  return url;
}
