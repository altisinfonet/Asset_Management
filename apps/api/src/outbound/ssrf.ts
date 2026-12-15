import { BlockList, isIP } from 'node:net';

/**
 * SSRF policy of outbound HTTP to customer-supplied URLs (M5-SNIPE-01, ED-71; reused by webhooks, M5-HOOK-02).
 *
 * A URL may be `http` or `https` only, carries no user name or password, and every address its host resolves to
 * must be public: loopback, private (RFC 1918, ULA), carrier-grade NAT, link-local (which holds the cloud metadata
 * service 169.254.169.254 / fd00:ec2::254), multicast, reserved, documentation and "this network" ranges are refused,
 * IPv4-mapped IPv6 included, and the IPv4-compatible (`::/96`) and IPv4-translated (`::ffff:0:0:0/96`) forms refused
 * whole. The check runs on the address the socket is about to CONNECT to (the request's own
 * DNS lookup, see `outbound.ts`), so a name that resolves to a public address when checked and to a private one when
 * used (DNS rebinding) is refused too.
 *
 * A self-hosted installation whose source sits on its own network names it in `OUTBOUND_PRIVATE_ALLOWLIST`:
 * `host` or `host:port` exactly as written in the URL, or a CIDR range of addresses. Nothing else is exempt.
 */

const BLOCKED_V4 = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const;
const BLOCKED_V6 = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  // IPv4-compatible (deprecated, RFC 4291 2.5.5.1: ::7f00:1 = ::127.0.0.1) and IPv4-translated (RFC 2765:
  // ::ffff:0:7f00:1) addresses embed an IPv4 address some stacks route to it (security review 2026-12-16)
  ['::', 96],
  ['::ffff:0:0:0', 96],
  ['64:ff9b::', 96], // NAT64 (can reach IPv4 private space)
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (embeds an IPv4 address)
  ['fc00::', 7], // unique local (fd00:ec2::254 metadata)
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const;

const blocked = new BlockList();
for (const [net, prefix] of BLOCKED_V4) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of BLOCKED_V6) blocked.addSubnet(net, prefix, 'ipv6');

/** An IPv4-mapped IPv6 address (`::ffff:10.0.0.1`) as its IPv4 address; else the address as given. */
export function unmapped(address: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (m) return m[1]!;
  // the hex form ::ffff:a00:1
  const h = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (h) {
    const hi = parseInt(h[1]!, 16);
    const lo = parseInt(h[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return address;
}

/** Is this IP address outside the public internet (or otherwise refused)? */
export function isPrivateAddress(address: string): boolean {
  const ip = unmapped(address.replace(/^\[|\]$/g, ''));
  const family = isIP(ip);
  if (family === 0) return true; // not an address: refuse
  return blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

export class OutboundPolicy {
  private readonly hosts = new Set<string>();
  private readonly ranges = new BlockList();
  private hasRanges = false;

  /** `allowlist`: the comma-separated `OUTBOUND_PRIVATE_ALLOWLIST`. Invalid entries throw (the config is wrong). */
  constructor(allowlist = '') {
    for (const raw of allowlist.split(',')) {
      const entry = raw.trim().toLowerCase();
      if (!entry) continue;
      if (entry.includes('/')) {
        const [net, len] = entry.split('/');
        const family = isIP(net ?? '');
        const prefix = Number(len);
        if (family === 0 || !Number.isInteger(prefix))
          throw new Error(`OUTBOUND_PRIVATE_ALLOWLIST: "${raw.trim()}" is not a CIDR range`);
        this.ranges.addSubnet(net!, prefix, family === 4 ? 'ipv4' : 'ipv6');
        this.hasRanges = true;
      } else {
        this.hosts.add(entry);
      }
    }
  }

  /** The host of the URL (and its port) is listed by name: its addresses are not checked. */
  hostAllowed(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    return this.hosts.has(host) || (url.port !== '' && this.hosts.has(`${host}:${url.port}`));
  }

  /** May a socket connect to this address (for a URL whose host is not listed)? */
  addressAllowed(address: string): boolean {
    if (!isPrivateAddress(address)) return true;
    if (!this.hasRanges) return false;
    const ip = unmapped(address);
    const family = isIP(ip);
    return family !== 0 && this.ranges.check(ip, family === 4 ? 'ipv4' : 'ipv6');
  }
}
