import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { ORGANISATION_MANAGE } from '@/lib/onboarding/api';

/**
 * The support console, the organisation's side (M6-TOPS-04, ED-82), over the generated client:
 * `GET /v1/settings/support-access` (the grant in force, earlier grants and the support sessions),
 * `POST` (grant, or replace the grant in force), `DELETE` (revoke) and
 * `GET /v1/settings/support-access/sessions/{id}/activity` (what one session did, from the audit log).
 * All need `organisation:manage` (an organisation-wide Administrator); a support session never reaches them.
 */
type S = components['schemas'];
export type SupportAccess = S['SupportAccess'];
export type SupportGrant = S['SupportGrant'];
export type SupportGrantCreate = S['SupportGrantCreate'];
export type SupportLevel = SupportGrant['level'];
export type SupportDuration = SupportGrant['duration'];
export type SupportSessionSummary = S['SupportSessionSummary'];
export type SupportActivity = S['SupportActivity'];
export type SupportActivityList = S['SupportActivityList'];
export type SupportPrincipal = S['SupportPrincipal'];

/** Who may grant support access (and see Settings > Support access). */
export const SUPPORT_ACCESS_PERMISSION = ORGANISATION_MANAGE;

export const SUPPORT_DURATIONS: readonly SupportDuration[] = ['1h', '24h', '7d'];
export const SUPPORT_LEVELS: readonly SupportLevel[] = ['read_only', 'allow_changes'];

/** Problem codes of a support session's limits (ED-82). */
export const SUPPORT_READ_ONLY = 'support-read-only';
export const SUPPORT_NOT_ALLOWED = 'support-not-allowed';
export const SUPPORT_SESSION_ENDED = 'support-session-ended';

const http = () => getApi().http;

export const supportAccessApi = {
  async get(): Promise<SupportAccess> {
    const { data } = await http().GET('/v1/settings/support-access');
    return data as SupportAccess;
  },
  async grant(body: SupportGrantCreate): Promise<SupportGrant> {
    const { data } = await http().POST('/v1/settings/support-access', { body });
    return data as SupportGrant;
  },
  async revoke(): Promise<void> {
    await http().DELETE('/v1/settings/support-access');
  },
  async activity(
    id: string,
    query: { cursor?: string; limit?: number } = {},
  ): Promise<SupportActivityList> {
    const { data } = await http().GET('/v1/settings/support-access/sessions/{id}/activity', {
      params: { path: { id }, query },
    });
    return data as SupportActivityList;
  },
};

export type SupportRequest = S['SupportRequest'];
export type SupportRequestCreate = S['SupportRequestCreate'];
export type SupportCategory = SupportRequest['category'];

/** What the web app says it is in a Contact support message (the email also has the browser's user agent). */
export const WEB_APP_VERSION = 'web';

/**
 * Help and support (M6-TOPS-06, ED-83): `POST /v1/support/requests`, a Contact support message of the signed-in
 * person (a browser session; never an API key nor a support session). The client adds an `Idempotency-Key`, so a
 * retried send is stored once.
 */
export const supportRequestsApi = {
  async create(body: SupportRequestCreate): Promise<SupportRequest> {
    const { data } = await http().POST('/v1/support/requests', { body });
    return data as SupportRequest;
  },
};

/**
 * The support session this browser is in (`auth.method: support`, `Me.support`), or null for anybody
 * else. In support mode the shell shows the banner and leaves out what a support session can never do.
 */
export function useSupportSession(): SupportPrincipal | null {
  const { me } = useAuth();
  if (me?.auth.method !== 'support') return null;
  return me.support ?? null;
}
