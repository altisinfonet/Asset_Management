import {
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  supportRequestCreateSchema,
} from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { SupportRequest } from '@/lib/support/api';
import { problem, requireSession } from './http';

/**
 * Mock of Contact support (M6-TOPS-06, ED-83; openapi `createSupportRequest`): validates the body with the shared
 * schema (`422 validation` with a pointer per field), answers a reference `SR-` + eight characters and, like the
 * API, refuses a sixth message of the same person within the hour (`429 too-many-requests` with `Retry-After`).
 * Nothing is mailed. The sent messages are kept for this page load only ({@link sentSupportRequests}).
 */

const PER_HOUR = 5;
const HOUR_MS = 3_600_000;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

interface MockSupportRequest extends SupportRequest {
  message: string;
  app_version: string | null;
  by: string;
}

const sent: MockSupportRequest[] = [];

/** What this page load sent (for the mock's unit test). */
export function sentSupportRequests(): readonly MockSupportRequest[] {
  return sent;
}

/** Forget the sent messages (tests). */
export function resetSupportRequests(): void {
  sent.length = 0;
}

function reference(): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += CROCKFORD[Math.floor(Math.random() * 32)];
  return `SR-${out}`;
}

export const helpHandlers: HttpHandler[] = [
  http.post('/v1/support/requests', async ({ request }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = supportRequestCreateSchema.safeParse(body);
    if (!parsed.success) {
      return problem(422, 'validation', 'Validation failed', {
        detail: 'The request body failed validation.',
        errors: parsed.error.issues.map((issue) => ({
          pointer: `/${issue.path.join('/')}`,
          message:
            issue.path[0] === 'message'
              ? `Write ${SUPPORT_MESSAGE_MIN} to ${SUPPORT_MESSAGE_MAX} characters.`
              : issue.message,
        })),
      });
    }
    const email = guard.user.email.toLowerCase();
    const now = Date.now();
    const recent = sent.filter((r) => r.by === email && now - Date.parse(r.created_at) < HOUR_MS);
    if (recent.length >= PER_HOUR) {
      const retryAfter = Math.max(
        1,
        Math.ceil((Date.parse(recent[0]!.created_at) + HOUR_MS - now) / 1000),
      );
      return problem(429, 'too-many-requests', 'Too many requests', {
        detail: `You can send ${PER_HOUR} messages to support in an hour.`,
        headers: { 'retry-after': String(retryAfter) },
      });
    }
    const created: MockSupportRequest = {
      id: crypto.randomUUID(),
      reference: reference(),
      category: parsed.data.category,
      reply_to: guard.user.email,
      created_at: new Date(now).toISOString(),
      message: parsed.data.message,
      app_version: parsed.data.app_version ?? null,
      by: email,
    };
    sent.push(created);
    const { message: _message, app_version: _version, by: _by, ...answer } = created;
    return HttpResponse.json<SupportRequest>(answer, { status: 201 });
  }),
];
