import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutboundError, OutboundPolicy, isPrivateAddress, outboundRequest } from './index.js';

describe('SSRF policy (ED-71)', () => {
  it.each([
    '127.0.0.1',
    '127.1.2.3',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00:ec2::254',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1',
    'not-an-ip',
  ])('refuses %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
    expect(new OutboundPolicy().addressAllowed(ip)).toBe(false);
  });

  it.each(['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111'])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it('the allow-list names hosts (with or without a port) and CIDR ranges', () => {
    const p = new OutboundPolicy('snipe.local, 127.0.0.1:8080, 10.20.0.0/16');
    expect(p.hostAllowed(new URL('http://SNIPE.local/api'))).toBe(true);
    expect(p.hostAllowed(new URL('http://127.0.0.1:8080/'))).toBe(true);
    expect(p.hostAllowed(new URL('http://127.0.0.1:8081/'))).toBe(false);
    expect(p.hostAllowed(new URL('http://localhost:8080/'))).toBe(false);
    expect(p.addressAllowed('10.20.3.4')).toBe(true);
    expect(p.addressAllowed('10.21.3.4')).toBe(false);
    expect(() => new OutboundPolicy('10.0.0.0/x')).toThrow(/CIDR/);
  });
});

describe('outboundRequest', () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/big') {
        res.end(Buffer.alloc(5000, 1));
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const req = { timeoutMs: 5000, maxBytes: 1000 };
  const kindOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      return e instanceof OutboundError ? e.kind : `other:${String(e)}`;
    }
  };

  it('refuses loopback, metadata, private and a name that resolves to loopback', async () => {
    const policy = new OutboundPolicy();
    expect(await kindOf(outboundRequest(policy, `http://127.0.0.1:${port}/`, req))).toBe(
      'blocked-address',
    );
    expect(await kindOf(outboundRequest(policy, 'http://169.254.169.254/latest', req))).toBe(
      'blocked-address',
    );
    expect(await kindOf(outboundRequest(policy, 'http://10.1.2.3/', req))).toBe('blocked-address');
    expect(await kindOf(outboundRequest(policy, `http://localhost:${port}/`, req))).toBe(
      'blocked-address',
    );
  });

  it('refuses other schemes and credentials in the URL', async () => {
    const policy = new OutboundPolicy();
    expect(await kindOf(outboundRequest(policy, 'ftp://example.com/', req))).toBe('invalid-url');
    expect(await kindOf(outboundRequest(policy, 'http://a:b@example.com/', req))).toBe(
      'invalid-url',
    );
    expect(await kindOf(outboundRequest(policy, 'not a url', req))).toBe('invalid-url');
  });

  it('connects to an allow-listed host:port and caps the body', async () => {
    const policy = new OutboundPolicy(`127.0.0.1:${port}`);
    const res = await outboundRequest(policy, `http://127.0.0.1:${port}/x`, {
      ...req,
      headers: { authorization: 'Bearer DEMO-SNIPE-TOKEN' },
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body.toString('utf8'))).toEqual({
      ok: true,
      auth: 'Bearer DEMO-SNIPE-TOKEN',
    });
    expect(await kindOf(outboundRequest(policy, `http://127.0.0.1:${port}/big`, req))).toBe(
      'too-large',
    );
  });

  it('an allow-listed CIDR range lets a name that resolves into it through', async () => {
    const policy = new OutboundPolicy('127.0.0.0/8, ::1/128');
    const res = await outboundRequest(policy, `http://localhost:${port}/`, req);
    expect(res.status).toBe(200);
  });
});
