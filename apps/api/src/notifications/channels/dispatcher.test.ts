import { describe, expect, it } from 'vitest';
import { ChannelDispatcher, type ChannelDispatcherDeps } from './dispatcher.js';

/** A resolver that answers every name with `address` (no network in a unit test). */
const resolver = (address: string) =>
  ((_host: string, _options: unknown, cb: (e: null, list: unknown) => void) =>
    cb(null, [{ address, family: 4 }])) as unknown as ChannelDispatcherDeps['resolve'];

const dispatcher = (address = '93.184.216.34', allowlist = '') =>
  new ChannelDispatcher({
    config: { OUTBOUND_PRIVATE_ALLOWLIST: allowlist },
    resolve: resolver(address),
  } as unknown as ChannelDispatcherDeps);

const code = async (app: 'slack' | 'teams', text: string, address?: string) => {
  const r = await dispatcher(address).checkLink(app, text);
  return r.ok ? 'ok' : r.code;
};

describe('the link of a Slack or Teams channel (ED-108)', () => {
  it('takes a Slack webhook link, trimmed', async () => {
    expect(
      await dispatcher().checkLink('slack', ' https://hooks.slack.com/services/T0/B0/x \n'),
    ).toEqual({ ok: true, url: 'https://hooks.slack.com/services/T0/B0/x' });
    expect(await code('slack', 'https://hooks.slack-gov.com/services/T0/B0/x')).toBe('ok');
  });

  it('takes a Teams Workflows link', async () => {
    expect(await code('teams', 'https://prod-1.westus.logic.azure.com:443/workflows/x?sig=y')).toBe(
      'ok',
    );
    expect(await code('teams', 'https://x.environment.api.powerplatform.com/workflows/x')).toBe(
      'ok',
    );
  });

  it('refuses the retired Office 365 connector links', async () => {
    expect(await code('teams', 'https://contoso.webhook.office.com/webhookb2/x')).toBe(
      'retired-connector',
    );
    expect(await code('teams', 'https://outlook.office.com/webhook/x')).toBe('retired-connector');
  });

  it("says when the link is the other app's", async () => {
    expect(await code('teams', 'https://hooks.slack.com/services/T0/B0/x')).toBe('wrong-app');
    expect(await code('slack', 'https://a.logic.azure.com/workflows/x')).toBe('wrong-app');
  });

  it('refuses http, other paths, other hosts and private addresses', async () => {
    expect(await code('slack', 'http://hooks.slack.com/services/x')).toBe('https-required');
    expect(await code('slack', 'https://hooks.slack.com/other')).toBe('invalid');
    expect(await code('slack', 'https://example.com/services/x')).toBe('invalid');
    expect(await code('teams', 'https://logic.azure.com.example.com/x')).toBe('invalid');
    expect(await code('slack', 'not a link')).toBe('invalid');
    expect(await code('slack', 'https://hooks.slack.com/services/x', '169.254.169.254')).toBe(
      'blocked-address',
    );
  });

  it('does not ask an allow-listed host for the shape of the app', async () => {
    const r = await dispatcher('127.0.0.1', '127.0.0.1:9').checkLink(
      'teams',
      'http://127.0.0.1:9/anything',
    );
    expect(r.ok).toBe(true);
  });
});
