import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { parseOutboundUrl } from './outbound.js';
import type { OutboundPolicy } from './ssrf.js';

export type OutboundUrlCheck =
  | { ok: true; url: URL }
  | { ok: false; code: 'invalid' | 'https-required' | 'dns' | 'blocked-address'; message: string };

/**
 * Checks a customer-supplied address when it is saved: http(s), no credentials, `https` unless the installation
 * allow-lists the host, and every address the name resolves to public (the same policy is applied again on every
 * connection: this check is for a clear answer now, not the protection).
 */
export async function checkOutboundUrl(
  policy: OutboundPolicy,
  text: string,
  resolve: typeof dnsLookup = dnsLookup,
): Promise<OutboundUrlCheck> {
  let url: URL;
  try {
    url = parseOutboundUrl(text.trim());
  } catch (err) {
    return { ok: false, code: 'invalid', message: (err as Error).message };
  }
  const allowed = policy.hostAllowed(url);
  if (url.protocol !== 'https:' && !allowed)
    return {
      ok: false,
      code: 'https-required',
      message: "Use an https:// address: events carry your organisation's data.",
    };
  if (!allowed) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses: string[];
    try {
      addresses =
        isIP(host) !== 0
          ? [host]
          : await new Promise<string[]>((done, fail) =>
              resolve(host, { all: true }, (err, list) =>
                err ? fail(err) : done((list as LookupAddress[]).map((a) => a.address)),
              ),
            );
    } catch {
      return { ok: false, code: 'dns', message: 'This host name could not be found.' };
    }
    if (addresses.length === 0 || addresses.some((a) => !policy.addressAllowed(a)))
      return {
        ok: false,
        code: 'blocked-address',
        message:
          'This address is on a private or reserved network (or the cloud metadata service); events are never sent there.',
      };
  }
  return { ok: true, url };
}
