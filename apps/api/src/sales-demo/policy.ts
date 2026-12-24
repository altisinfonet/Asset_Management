import type { AuthContext } from '../auth/index.js';
import { isSalesDemoSettings, salesDemoOwnerOf } from '../demo/index.js';
import { problem } from '../platform/index.js';
import type { TenancyService, Tx } from '../tenancy/index.js';

/** In a tenant transaction: the settings of the organisation. */
async function settingsOf(trx: Tx, tenantId?: string): Promise<unknown> {
  const tenant = await trx.tenant.findFirst({
    ...(tenantId ? { where: { id: tenantId } } : {}),
    select: { settings: true },
  });
  return tenant?.settings;
}

/** In a tenant transaction: is this the sales demo organisation (ED-110)? */
export async function isSalesDemoTenant(trx: Tx, tenantId: string): Promise<boolean> {
  return isSalesDemoSettings(await settingsOf(trx, tenantId));
}

/**
 * In the sales demo organisation's tenant transaction: the Owner's email, the one address its mail may go to. `null`
 * in any other organisation (and when no Owner is recorded).
 */
export async function salesDemoOwnerEmail(trx: Tx): Promise<string | null> {
  const settings = await settingsOf(trx);
  const ownerId = isSalesDemoSettings(settings) ? salesDemoOwnerOf(settings) : null;
  if (!ownerId) return null;
  const owner = await trx.user_account.findUnique({
    where: { id: ownerId },
    select: { email: true },
  });
  return owner?.email ?? null;
}

/** What nobody may do inside the demo, with the sentence the `403` carries. */
const REFUSED = {
  payments: 'This is the demo organisation; payments are switched off.',
  'new-organisation':
    "The demo organisation's account cannot create or join another organisation: a reset could not undo it.",
  'account-deletion':
    'Your account cannot be deleted in the demo organisation: a reset could not bring it back.',
  'owner-login':
    "The demo organisation's own login cannot be changed or deleted by someone else: a reset could not undo it.",
} as const;

/** In a tenant transaction: is `userId` the Owner's login of the sales demo organisation? */
export async function isSalesDemoOwner(trx: Tx, userId: string): Promise<boolean> {
  const settings = await settingsOf(trx);
  return isSalesDemoSettings(settings) && salesDemoOwnerOf(settings) === userId.toLowerCase();
}

/**
 * In the caller's tenant transaction, before anything is written: nobody but the Owner changes or deletes the Owner's
 * login of the sales demo organisation (the demo's mail goes to its address, and a reset keeps it as it is).
 */
export async function assertOwnerLoginUntouched(
  trx: Tx,
  auth: AuthContext,
  targetUserId: string,
): Promise<void> {
  if (targetUserId === auth.userId) return;
  if (await isSalesDemoOwner(trx, targetUserId)) throw problem.forbidden(REFUSED['owner-login']);
}

/**
 * What the sales demo organisation refuses (ED-110), whatever the role: paying, creating or joining another
 * organisation and deleting an account. A reset could not undo them.
 */
export class SalesDemoPolicy {
  constructor(private readonly tenancy: TenancyService) {}

  async assertAllowed(
    auth: AuthContext,
    action: Exclude<keyof typeof REFUSED, 'owner-login'>,
  ): Promise<void> {
    const demo = await this.tenancy.withTenantTx({ tenantId: auth.tenantId }, (trx) =>
      isSalesDemoTenant(trx, auth.tenantId),
    );
    if (demo) throw problem.forbidden(REFUSED[action]);
  }
}
