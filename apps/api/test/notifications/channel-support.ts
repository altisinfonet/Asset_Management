import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import {
  CHANNEL_ALERT_TYPES,
  channelLinkContext,
  linkHint,
  type ChannelAlertType,
  type ChannelApp,
} from '../../src/notifications/channels/catalogue.js';
import { type TenantFixture, ownerTenantSql, testPorts, unique } from '../lifecycle/support.js';

/** A fake of Slack's or Teams' receiving end, on 127.0.0.1 (allow-list it for the app). */
export interface FakeChannelApp {
  base: string;
  received: Array<{ path: string; body: unknown }>;
  close(): Promise<void>;
}

type Answer = { status: number; body?: string; headers?: Record<string, string> };

async function startFake(
  answer: (path: string, seen: number, url: string) => Answer,
): Promise<FakeChannelApp> {
  const received: FakeChannelApp['received'] = [];
  let base = '';
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const path = req.url ?? '';
      received.push({ path, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      const seen = received.filter((r) => r.path === path).length;
      const a = answer(path, seen, `${base}${path}`);
      res.writeHead(a.status, a.headers);
      res.end(a.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    base,
    received,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

/**
 * `/services/T0/B0/ok...` 200 `ok`, `/gone` 404 `no_service`, `/busy` 429 with `Retry-After: 1` once per path then
 * 200 (`/flood`: eight times, `/storm`: five times), `/fail` 500 with a body that quotes the request's URL.
 */
export const startFakeSlack = () =>
  startFake((path, seen, url) => {
    if (path.startsWith('/services/T0/B0/gone')) return { status: 404, body: 'no_service' };
    // the first requests of a path are too many: `/flood` eight, `/storm` five, `/busy` one
    const limit = path.startsWith('/services/T0/B0/flood')
      ? 8
      : path.startsWith('/services/T0/B0/storm')
        ? 5
        : path.startsWith('/services/T0/B0/busy')
          ? 1
          : 0;
    if (seen <= limit)
      return { status: 429, body: 'rate_limited', headers: { 'retry-after': '1' } };
    if (path.startsWith('/services/T0/B0/fail'))
      return { status: 500, body: `could not handle ${url} (${path})` };
    return { status: 200, body: 'ok' };
  });

/** A Teams Workflows webhook: `/workflows/ok...` answers 202 with no body. */
export const startFakeTeams = () =>
  startFake((path) => ({ status: path.startsWith('/workflows/ok') ? 202 : 404 }));

/** A link's secret part, made at test time. */
export const newToken = (): string => randomBytes(18).toString('hex');

/**
 * A channel written as the owner, its link encrypted with the SecretBox the test app is given (`testPorts`; asking the
 * app for `SECRET_BOX` gives the platform module's own, which the app's providers do not receive).
 */
export async function seedChannel(
  t: TenantFixture,
  c: { app: ChannelApp; url: string; types?: ChannelAlertType[]; name?: string },
): Promise<string> {
  const id = uuidv7();
  const secret = await testPorts.secretBox.encrypt(
    Buffer.from(c.url, 'utf8'),
    channelLinkContext(t.tenantId, id),
  );
  await ownerTenantSql(
    t.tenantId,
    `insert into app.notification_channel (id, tenant_id, name, app, link_secret, link_key_id, link_hint, types)
     values ($1, $2, $3, $4, $5, 'test', $6, $7)`,
    [
      id,
      t.tenantId,
      c.name ?? unique('Channel'),
      c.app,
      Buffer.from(secret),
      linkHint(c.url),
      c.types ?? [...CHANNEL_ALERT_TYPES],
    ],
  );
  return id;
}
