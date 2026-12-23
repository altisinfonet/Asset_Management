import type { components } from '@axemtra/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { CHANNEL_ALERT_TYPES } from '@/lib/notifications/channels-api';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import { currentOrganisationKey } from './onboarding-handlers';
import { planView } from './plan-handlers';
import { onMockReset } from './state';

/**
 * Mock of the Slack and Microsoft Teams channels (V1.1-3, ED-108; openapi tag `Notifications`). One list
 * per organisation in `localStorage`, seeded with an active Slack channel ("IT team") and a Teams channel
 * paused after failures ("Library"). The link is never kept: only `link_hint` and whether its host has
 * `down` in the name (a test of such a link fails). Like the API, adding, changing, resuming and testing
 * need the plan feature `chat_alerts`; reading, pausing and deleting work on every plan.
 * `notification:manage` only. Mock-only.
 */
type S = components['schemas'];
type Channel = S['NotificationChannel'];
type App = Channel['app'];
interface MockChannel extends Channel {
  version: number;
  fails: boolean;
}

const PERMISSION = { permission: 'notification:manage' } as const;
const MUTATION = { mutation: true, permission: 'notification:manage' } as const;
const KEY = 'at-mock-channels';
const MAX_CHANNELS = 20;
const HOUR = 3_600_000;

let memory: Record<string, MockChannel[]> | undefined;

function all(): Record<string, MockChannel[]> {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Record<string, MockChannel[]>) : {};
  } catch {
    memory = {};
  }
  return memory;
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(all()));
  } catch {
    // storage unavailable: memory only
  }
}

onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

const iso = (ms: number) => new Date(ms).toISOString();

let sequence = 0;
function newId(): string {
  sequence += 1;
  const tail = (Date.now().toString(16) + sequence.toString(16).padStart(4, '0')).slice(-12);
  return `0190a6b2-00ec-7000-9000-${tail.padStart(12, '0')}`;
}

function channelOf(userId: string, extra: Partial<MockChannel>): MockChannel {
  const now = iso(Date.now());
  return {
    id: newId(),
    name: '',
    app: 'slack',
    link_hint: '…',
    types: [...CHANNEL_ALERT_TYPES],
    status: 'active',
    paused_reason: null,
    paused_at: null,
    consecutive_failures: 0,
    failing_since: null,
    last_post_at: null,
    last_post_status: null,
    last_error: null,
    last_success_at: null,
    created_by: userId,
    created_at: now,
    updated_at: now,
    version: 1,
    fails: false,
    ...extra,
  };
}

function seed(userId: string): MockChannel[] {
  const now = Date.now();
  return [
    channelOf(userId, {
      name: 'IT team',
      link_hint: '…k3Qp',
      last_post_at: iso(now - 3 * HOUR),
      last_post_status: 'succeeded',
      last_success_at: iso(now - 3 * HOUR),
      created_at: iso(now - 720 * HOUR),
    }),
    channelOf(userId, {
      name: 'Library',
      app: 'teams',
      link_hint: '…9fZt',
      status: 'paused',
      paused_reason: 'failures',
      paused_at: iso(now - 48 * HOUR),
      consecutive_failures: 8,
      failing_since: iso(now - 72 * HOUR),
      last_post_at: iso(now - 48 * HOUR),
      last_post_status: 'failed',
      last_error: "The app answered HTTP 404 to the channel's link (…9fZt).",
      last_success_at: iso(now - 96 * HOUR),
      created_at: iso(now - 480 * HOUR),
    }),
  ];
}

function channelsOf(userId: string): MockChannel[] {
  const key = currentOrganisationKey() ?? 'default';
  const records = all();
  if (!records[key]) {
    records[key] = seed(userId);
    save();
  }
  return records[key]!;
}

const viewOf = ({ version: _v, fails: _f, ...rest }: MockChannel): Channel => rest;
const answer = (channel: MockChannel) =>
  HttpResponse.json(viewOf(channel), { headers: { ETag: etagOf(channel.version) } });
const notFound = () => problem(404, 'not-found', 'Channel not found.');

const planRefusal = () =>
  planView().features.chat_alerts
    ? null
    : problem(403, 'plan-feature', 'Not included in your plan', {
        extensions: {
          feature: 'chat_alerts',
          plan: planView().plan.key,
          upgrade_url: '/settings/plan',
        },
      });

type Problem = { pointer: string; message: string; code: string };
const invalid = (errors: Problem[]) =>
  problem(422, 'validation-failed', 'The request has invalid fields', { errors });

const RETIRED =
  'Microsoft has retired these connector links. In Teams, use Workflows: "Post to a channel when a webhook request is received", and paste its link.';

/** The checks of the API's `checkLink`; a host with `down` in its name stands for one that is allowed. */
function checkLink(app: App, value: unknown): { url: URL } | { problem: Problem } {
  const refuse = (code: string, message: string) => ({
    problem: { pointer: '/url', code, message },
  });
  let url: URL;
  try {
    url = new URL(typeof value === 'string' ? value.trim() : '');
  } catch {
    return refuse('invalid', 'This is not a valid address.');
  }
  if (url.protocol !== 'https:') return refuse('https-required', 'Use an https:// link.');
  const host = url.hostname.toLowerCase();
  if (host.includes('down')) return { url };
  if (host === 'outlook.office.com' || host.endsWith('.webhook.office.com'))
    return refuse('retired-connector', RETIRED);
  const slack = host === 'hooks.slack.com' || host === 'hooks.slack-gov.com';
  const teams = host.endsWith('.logic.azure.com') || host.endsWith('.powerplatform.com');
  if (app === 'slack' && teams)
    return refuse(
      'wrong-app',
      'This is a Microsoft Teams link; choose Teams or paste a Slack link.',
    );
  if (app === 'teams' && slack)
    return refuse('wrong-app', 'This is a Slack link; choose Slack or paste a Teams link.');
  if (app === 'slack' && !(slack && url.pathname.startsWith('/services/')))
    return refuse(
      'invalid',
      'This is not a Slack incoming webhook link (https://hooks.slack.com/services/...).',
    );
  if (app === 'teams' && !teams)
    return refuse('invalid', 'This is not the link of a Teams Workflows webhook.');
  return { url };
}

const hintOf = (url: URL) => `…${url.toString().slice(-4)}`;
const failsAt = (url: URL) => url.hostname.includes('down');

function checkName(value: unknown, errors: Problem[]): void {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100)
    errors.push({ pointer: '/name', code: 'invalid', message: 'Enter 1 to 100 characters.' });
}

function checkTypes(value: unknown, errors: Problem[]): void {
  const known: readonly string[] = CHANNEL_ALERT_TYPES;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    new Set(value).size !== value.length ||
    !value.every((type) => typeof type === 'string' && known.includes(type))
  )
    errors.push({ pointer: '/types', code: 'invalid', message: 'Choose at least one alert.' });
}

const testResult = (fails: boolean) =>
  HttpResponse.json(
    fails
      ? { ok: false, status: 404, message: 'The app answered HTTP 404.' }
      : { ok: true, status: 200, message: 'The test message was posted.' },
  );

const json = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await request.json();
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const channelHandlers: HttpHandler[] = [
  http.get('/v1/notification-channels', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    return HttpResponse.json({ data: channelsOf(guard.user.id).map(viewOf) });
  }),

  http.post('/v1/notification-channels', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = planRefusal();
    if (refused) return refused;
    const body = await json(request);
    const app: App = body.app === 'teams' ? 'teams' : 'slack';
    const errors: Problem[] = [];
    checkName(body.name, errors);
    if (body.types !== undefined) checkTypes(body.types, errors);
    const link = checkLink(app, body.url);
    if ('problem' in link) return invalid([...errors, link.problem]);
    if (errors.length) return invalid(errors);
    const channels = channelsOf(guard.user.id);
    if (channels.length >= MAX_CHANNELS)
      return problem(409, 'conflict', 'Too many channels', {
        detail: `An organisation can have at most ${MAX_CHANNELS} channels.`,
      });
    const channel = channelOf(guard.user.id, {
      name: (body.name as string).trim(),
      app,
      link_hint: hintOf(link.url),
      fails: failsAt(link.url),
      ...(body.types ? { types: body.types as Channel['types'] } : {}),
    });
    channels.push(channel);
    save();
    return HttpResponse.json(viewOf(channel), {
      status: 201,
      headers: {
        ETag: etagOf(channel.version),
        Location: `/v1/notification-channels/${channel.id}`,
      },
    });
  }),

  http.post('/v1/notification-channels/test', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = planRefusal();
    if (refused) return refused;
    const body = await json(request);
    const link = checkLink(body.app === 'teams' ? 'teams' : 'slack', body.url);
    return 'problem' in link ? invalid([link.problem]) : testResult(failsAt(link.url));
  }),

  http.get('/v1/notification-channels/:id', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const channel = channelsOf(guard.user.id).find((c) => c.id === params.id);
    return channel ? answer(channel) : notFound();
  }),

  http.patch('/v1/notification-channels/:id', async ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = planRefusal();
    if (refused) return refused;
    const channel = channelsOf(guard.user.id).find((c) => c.id === params.id);
    if (!channel) return notFound();
    const stale = checkIfMatch(request, channel.version);
    if (stale) return stale;
    const body = await json(request);
    const errors: Problem[] = [];
    if ('name' in body) checkName(body.name, errors);
    if ('types' in body) checkTypes(body.types, errors);
    const link = 'url' in body ? checkLink(channel.app, body.url) : null;
    if (link && 'problem' in link) errors.push(link.problem);
    if (errors.length) return invalid(errors);
    if ('name' in body) channel.name = (body.name as string).trim();
    if ('types' in body) channel.types = body.types as Channel['types'];
    if (link && 'url' in link) {
      Object.assign(channel, {
        link_hint: hintOf(link.url),
        fails: failsAt(link.url),
        consecutive_failures: 0,
        failing_since: null,
        last_post_at: null,
        last_post_status: null,
        last_error: null,
        last_success_at: null,
      });
    }
    channel.version += 1;
    channel.updated_at = iso(Date.now());
    save();
    return answer(channel);
  }),

  http.delete('/v1/notification-channels/:id', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const channels = channelsOf(guard.user.id);
    const index = channels.findIndex((c) => c.id === params.id);
    if (index < 0) return notFound();
    const stale = checkIfMatch(request, channels[index]!.version);
    if (stale) return stale;
    channels.splice(index, 1);
    save();
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/notification-channels/:id/pause', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const channel = channelsOf(guard.user.id).find((c) => c.id === params.id);
    if (!channel) return notFound();
    if (channel.status !== 'paused') {
      channel.status = 'paused';
      channel.paused_reason = 'manual';
      channel.paused_at = iso(Date.now());
      channel.version += 1;
      channel.updated_at = channel.paused_at;
      save();
    }
    return answer(channel);
  }),

  http.post('/v1/notification-channels/:id/resume', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = planRefusal();
    if (refused) return refused;
    const channel = channelsOf(guard.user.id).find((c) => c.id === params.id);
    if (!channel) return notFound();
    if (channel.status !== 'active') {
      channel.status = 'active';
      channel.paused_reason = null;
      channel.paused_at = null;
      channel.consecutive_failures = 0;
      channel.failing_since = null;
      channel.version += 1;
      channel.updated_at = iso(Date.now());
      save();
    }
    return answer(channel);
  }),

  http.post('/v1/notification-channels/:id/test', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = planRefusal();
    if (refused) return refused;
    const channel = channelsOf(guard.user.id).find((c) => c.id === params.id);
    return channel ? testResult(channel.fails) : notFound();
  }),
];
