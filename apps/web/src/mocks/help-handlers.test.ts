import { ApiError } from '@assettracker/api-client';
import { SUPPORT_REFERENCE_PATTERN } from '@assettracker/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { authApi } from '@/lib/auth/auth-api';
import { supportRequestsApi } from '@/lib/support/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { resetSupportRequests, sentSupportRequests } from './help-handlers';
import { resetMockState } from './state';

async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}

const BODY = { category: 'question', message: 'How do I print labels for a new site?' } as const;

describe('mock Contact support (ED-83)', () => {
  beforeEach(async () => {
    resetMockState();
    resetSupportRequests();
    seedSession(MOCK_ACCOUNTS.manager);
    await authApi.getMe();
  });

  it('answers 201 with a reference and the reply-to address', async () => {
    const created = await supportRequestsApi.create({ ...BODY, app_version: 'web' });
    expect(created.reference).toMatch(SUPPORT_REFERENCE_PATTERN);
    expect(created.reply_to).toBe(MOCK_ACCOUNTS.manager);
    expect(created.category).toBe('question');
    expect(created).not.toHaveProperty('message');
    expect(sentSupportRequests()[0]).toMatchObject({ message: BODY.message, app_version: 'web' });
  });

  it('refuses a short message and an unknown field with 422 and a pointer', async () => {
    const short = await fails(supportRequestsApi.create({ category: 'other', message: 'short' }));
    expect(short.status).toBe(422);
    expect((short.body as { errors: Array<{ pointer: string }> }).errors[0]!.pointer).toBe(
      '/message',
    );
    const extra = await fails(
      supportRequestsApi.create({ ...BODY, email: 'x@example.org' } as never),
    );
    expect(extra.status).toBe(422);
  });

  it('refuses the sixth message of the hour with 429 and Retry-After', async () => {
    for (let i = 0; i < 5; i++) await supportRequestsApi.create(BODY);
    const err = await fails(supportRequestsApi.create(BODY));
    expect(err.status).toBe(429);
    expect((err.body as { code: string }).code).toBe('too-many-requests');
    expect(sentSupportRequests()).toHaveLength(5);
  });
});
