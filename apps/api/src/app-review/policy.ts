import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { problem } from '../platform/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';

/**
 * `app.tenant.settings.app_review = true` marks the App Review demo organisation (M6-MOBL-01, ED-95): the permanent
 * organisation Apple's and Google's reviewers sign in to. Set only by `cli demo:review-tenant` (and kept by its reset);
 * no endpoint writes it.
 */
export const APP_REVIEW_SETTING = 'app_review';

export function isAppReviewSettings(settings: unknown): boolean {
  return (
    !!settings &&
    typeof settings === 'object' &&
    (settings as Record<string, unknown>)[APP_REVIEW_SETTING] === true
  );
}

/** In a tenant transaction: is this the App Review demo organisation? */
export async function isAppReviewTenant(trx: Tx, tenantId: string): Promise<boolean> {
  const tenant = await trx.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  return isAppReviewSettings(tenant?.settings);
}

/** What the reviewer may not do, with the sentence the `403` carries. */
const REFUSED = {
  'mfa-enrolment':
    'Two-step verification cannot be turned on in the App Review demo organisation: the next reviewer could not sign in.',
  'new-organisation':
    'The App Review demo account cannot create or join another organisation: it works only inside the demo organisation.',
} as const;

/**
 * What the App Review account cannot do (ED-95), on top of its role (Asset manager: no users, roles, API keys,
 * webhooks, integrations, plan, billing, data export or organisation settings):
 *  - turn on two-step verification (the account must stay usable by the next reviewer; the organisation's MFA policy
 *    never applies to it either, `parseMfaPolicy`);
 *  - create or join another organisation ("Create an organisation"), which would take it outside the demo.
 */
@Injectable()
export class AppReviewPolicy {
  constructor(private readonly tenancy: TenancyService) {}

  async assertAllowed(auth: AuthContext, action: keyof typeof REFUSED): Promise<void> {
    const review = await this.tenancy.withTenantTx({ tenantId: auth.tenantId }, (trx) =>
      isAppReviewTenant(trx, auth.tenantId),
    );
    if (review) throw problem.forbidden(REFUSED[action]);
  }
}
