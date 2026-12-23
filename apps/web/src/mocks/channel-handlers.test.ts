import { ApiError } from '@axemtra/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { channelsApi } from '@/lib/notifications/channels-api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';

/**
 * The Slack and Teams channels mock follows docs/engineering/openapi.yaml (V1.1-3, ED-108): the link is
 * write-only (only `link_hint` comes back and nothing keeps it), the retired connector links are refused,
 * a `down` host fails the test, and the Free plan cannot add, change or test a channel.
 */
// built from obviously fake parts: no link in the tests looks like a real one
const slackLink = [
  'https:/',
  'hooks.slack.com',
  'services',
  'FAKE',
  'FAKE',
  'not-a-secret-Q7w9',
].join('/');
const downLink = ['https:/', 'down.example.test', 'FAKE'].join('/');

async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const body = (err: ApiError) =>
  err.body as { code?: string; errors?: Array<{ pointer: string; code?: string }> };
const free = () =>
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan: { key: 'free' } }));

describe('mock notification channels', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('seeds an active Slack channel and a Teams channel paused after failures', async () => {
    const channels = await channelsApi.list();
    expect(channels.map((c) => [c.name, c.app, c.status, c.paused_reason])).toEqual([
      ['IT team', 'slack', 'active', null],
      ['Library', 'teams', 'paused', 'failures'],
    ]);
  });

  it('answers a create with the last 4 characters only, and never stores the link', async () => {
    const created = await channelsApi.create({ name: 'Ops', app: 'slack', url: slackLink });
    expect(created.link_hint).toBe('…Q7w9');
    expect(created).not.toHaveProperty('url');
    expect(created.types).toHaveLength(8);
    const stored = Object.keys(window.localStorage)
      .map((key) => window.localStorage.getItem(key))
      .join('\n');
    expect(stored).toContain('…Q7w9');
    expect(stored).not.toContain('not-a-secret');
    expect(stored).not.toContain(slackLink);
  });

  it('refuses the retired connector links and a link of the other app', async () => {
    const retired = ['https:/', 'fake.webhook.office.com', 'FAKE'].join('/');
    const err = await fails(channelsApi.create({ name: 'Old', app: 'teams', url: retired }));
    expect(err.status).toBe(422);
    expect(body(err).errors).toEqual([
      expect.objectContaining({ pointer: '/url', code: 'retired-connector' }),
    ]);
    const wrong = await fails(channelsApi.testLink({ app: 'teams', url: slackLink }));
    expect(body(wrong).errors?.[0]?.code).toBe('wrong-app');
  });

  it('fails the test of a link whose host is down', async () => {
    await expect(channelsApi.testLink({ app: 'slack', url: downLink })).resolves.toMatchObject({
      ok: false,
      status: 404,
    });
    await expect(channelsApi.testLink({ app: 'slack', url: slackLink })).resolves.toMatchObject({
      ok: true,
    });
  });

  it('updates and deletes with If-Match', async () => {
    const [first] = await channelsApi.list();
    const { etag } = await channelsApi.get(first!.id);
    const updated = await channelsApi.update(first!.id, etag, { name: 'IT desk' });
    expect(updated.value.name).toBe('IT desk');
    expect((await fails(channelsApi.update(first!.id, etag, { name: 'x' }))).status).toBe(412);
    await channelsApi.remove(first!.id, updated.etag);
    expect(await channelsApi.list()).toHaveLength(1);
  });

  it('on Free refuses add, change, resume and test, and still lists, pauses and deletes', async () => {
    const [first, second] = await channelsApi.list();
    free();
    for (const attempt of [
      () => channelsApi.create({ name: 'Ops', app: 'slack', url: slackLink }),
      () => channelsApi.update(first!.id, undefined, { name: 'x' }),
      () => channelsApi.resume(second!.id),
      () => channelsApi.test(first!.id),
      () => channelsApi.testLink({ app: 'slack', url: slackLink }),
    ]) {
      const err = await fails(attempt());
      expect(err.status).toBe(403);
      expect(body(err).code).toBe('plan-feature');
    }
    expect(await channelsApi.list()).toHaveLength(2);
    await expect(channelsApi.pause(first!.id)).resolves.toMatchObject({ status: 'paused' });
    await channelsApi.remove(second!.id);
    expect(await channelsApi.list()).toHaveLength(1);
  });

  it('is for administrators only', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    expect((await fails(channelsApi.list())).status).toBe(403);
  });
});
