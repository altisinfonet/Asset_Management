import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OutboundError,
  OutboundPolicy,
  checkOutboundUrl,
  isPrivateAddress,
  outboundRequest,
} from './index.js';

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
    // IPv4-compatible (::/96) and IPv4-translated (::ffff:0:0:0/96) forms of loopback and metadata
    // (security review 2026-12-16)
    '::7f00:1',
    '::127.0.0.1',
    '::a9fe:a9fe',
    '::ffff:0:7f00:1',
    '::ffff:0:a9fe:a9fe',
    '0:0:0:0:ffff:0:7f00:1',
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

describe('outboundRequest: POST and hostile DNS (webhooks, ED-74)', () => {
  let server: Server;
  let port = 0;
  let hits = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits += 1;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url === '/redirect') {
          res.statusCode = 302;
          res.setHeader('location', 'http://169.254.169.254/latest/meta-data/');
          res.end();
          return;
        }
        res.end(`${req.method}:${Buffer.concat(chunks).toString('utf8')}:${'x'.repeat(5000)}`);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  type Resolver = NonNullable<Parameters<typeof outboundRequest>[2]['resolve']>;
  /** A resolver that answers `answers[i]` on its i-th call (the last one after that). */
  const resolver = (answers: string[][]): Resolver => {
    let call = 0;
    return ((_host: string, _opts: unknown, cb: (e: null, a: unknown) => void) => {
      const list = answers[Math.min(call, answers.length - 1)]!;
      call += 1;
      cb(
        null,
        list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
      );
    }) as unknown as Resolver;
  };
  const post = { method: 'POST' as const, body: '{}', timeoutMs: 5000, maxBytes: 100 };

  it('POSTs the body and keeps the first maxBytes of a long answer with truncate', async () => {
    const policy = new OutboundPolicy(`127.0.0.1:${port}`);
    const res = await outboundRequest(policy, `http://127.0.0.1:${port}/hook`, {
      ...post,
      body: '{"a":1}',
      maxBytes: 20,
      truncate: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.toString('utf8')).toBe('POST:{"a":1}:xxxxxxx');
  });

  it('does not follow a redirect to the metadata service: the caller sees the 302', async () => {
    const policy = new OutboundPolicy(`127.0.0.1:${port}`);
    const before = hits;
    const res = await outboundRequest(policy, `http://127.0.0.1:${port}/redirect`, post);
    expect(res.status).toBe(302);
    expect(hits).toBe(before + 1);
  });

  it.each([
    [['127.0.0.1']],
    [['169.254.169.254']],
    [['::ffff:169.254.169.254']],
    [['::ffff:a9fe:a9fe']],
    [['93.184.216.34', '10.0.0.5']],
  ])('a name that resolves to %j is refused at connect time, nothing is sent', async (answer) => {
    const before = hits;
    await expect(
      outboundRequest(new OutboundPolicy(), `http://rebind.example:${port}/hook`, {
        ...post,
        resolve: resolver([answer]),
      }),
    ).rejects.toMatchObject({ kind: 'blocked-address' });
    expect(hits).toBe(before);
  });

  it('DNS rebinding: public when checked first, loopback when connecting: refused (the check is the connect lookup)', async () => {
    const policy = new OutboundPolicy();
    const resolve = resolver([['93.184.216.34'], ['127.0.0.1']]);
    // a first lookup (as the save-time check makes) passes...
    const first = await new Promise<Array<{ address: string }>>((done) =>
      (resolve as unknown as (h: string, o: unknown, cb: (e: unknown, a: never) => void) => void)(
        'rebind.example',
        { all: true },
        (_e, list) => done(list),
      ),
    );
    expect(policy.addressAllowed(first[0]!.address)).toBe(true);
    // ...the connection resolves again and is refused before any byte reaches the loopback server
    const before = hits;
    await expect(
      outboundRequest(policy, `http://rebind.example:${port}/hook`, { ...post, resolve }),
    ).rejects.toMatchObject({ kind: 'blocked-address' });
    expect(hits).toBe(before);
  });

  it.each([
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[fd00:ec2::254]/',
    'http://[::7f00:1]/',
    'http://[::ffff:0:7f00:1]/',
  ])('refuses the literal address %s', async (url) => {
    await expect(
      outboundRequest(new OutboundPolicy(), url, { ...post, timeoutMs: 2000 }),
    ).rejects.toMatchObject({ kind: 'blocked-address' });
  });

  it('a server that drips its answer cannot hold a request past the total deadline (security review 2026-12-16)', async () => {
    // one byte every 300 ms keeps the socket's idle timeout (1 s) from ever firing; the deadline covers the whole
    // request: connect, headers and body
    const drip = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      const t = setInterval(() => res.write('x'), 300);
      res.on('close', () => clearInterval(t));
    });
    await new Promise<void>((r) => drip.listen(0, '127.0.0.1', r));
    const dripPort = (drip.address() as AddressInfo).port;
    try {
      const started = Date.now();
      await expect(
        outboundRequest(
          new OutboundPolicy(`127.0.0.1:${dripPort}`),
          `http://127.0.0.1:${dripPort}/`,
          {
            ...post,
            timeoutMs: 1000,
            maxBytes: 2048,
            truncate: true,
          },
        ),
      ).rejects.toMatchObject({ kind: 'timeout' });
      expect(Date.now() - started).toBeLessThan(2500);
    } finally {
      drip.closeAllConnections();
      await new Promise<void>((r) => drip.close(() => r()));
    }
  });

  it('the deadline also covers a server that accepts the connection and never answers', async () => {
    const mute = createServer(() => undefined);
    await new Promise<void>((r) => mute.listen(0, '127.0.0.1', r));
    const mutePort = (mute.address() as AddressInfo).port;
    try {
      const started = Date.now();
      await expect(
        outboundRequest(
          new OutboundPolicy(`127.0.0.1:${mutePort}`),
          `http://127.0.0.1:${mutePort}/`,
          {
            ...post,
            timeoutMs: 800,
          },
        ),
      ).rejects.toMatchObject({ kind: 'timeout' });
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      mute.closeAllConnections();
      await new Promise<void>((r) => mute.close(() => r()));
    }
  });
});

describe('checkOutboundUrl (the check when an address is saved)', () => {
  const to = (address: string) =>
    ((_host: string, _options: unknown, cb: (e: null, list: unknown) => void) =>
      cb(null, [{ address, family: 4 }])) as never;
  const policy = new OutboundPolicy('');

  it('gives the parsed URL of a trimmed public https address', async () => {
    const r = await checkOutboundUrl(policy, ' https://example.com/a \n', to('93.184.216.34'));
    expect(r.ok && r.url.toString()).toBe('https://example.com/a');
  });

  it('says why an address is refused', async () => {
    const code = async (text: string, address = '93.184.216.34') => {
      const r = await checkOutboundUrl(policy, text, to(address));
      return r.ok ? 'ok' : r.code;
    };
    expect(await code('ftp://example.com')).toBe('invalid');
    expect(await code('http://example.com')).toBe('https-required');
    expect(await code('https://example.com', '10.0.0.1')).toBe('blocked-address');
    expect(await code('https://127.0.0.1/')).toBe('blocked-address');
    const noName = await checkOutboundUrl(policy, 'https://nowhere.test', ((
      _h: string,
      _o: unknown,
      cb: (e: Error) => void,
    ) => cb(new Error('ENOTFOUND'))) as never);
    expect(!noName.ok && noName.code).toBe('dns');
  });
});
