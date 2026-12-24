import type { ControlPlaneMailer } from '../billing/index.js';
import { recipientRegional } from '../languages/index.js';
import { mailDay, mailText } from '../mail/index.js';
import { usersWithPermission } from '../notifications/index.js';
import { salesDemoAllows } from '../sales-demo/mail-rule.js';
import { isSalesDemoTenant, salesDemoOwnerEmail } from '../sales-demo/policy.js';
import { type TenancyService, tenantTimeZone } from '../tenancy/index.js';

/** Which notice: at the cancellation, or the last one before the purge (M6-TOPS-02, ED-94). */
export type LifecycleNotice = 'cancelled' | 'purge_soon';

interface Recipient {
  email: string;
  language: string;
  locale: string;
}

/**
 * The organisation-wide Administrators (holders of `organisation:manage` across the organisation: location
 * Administrators never get organisation-only news, AUDIT B.109) with their language and regional format, read as the
 * runtime role in the organisation's own transaction. A suspended or cancelled organisation is still readable this
 * way (only requests and jobs check the status). In the sales demo organisation only the Owner's address is kept
 * (ED-110).
 */
async function administrators(
  tenancy: TenancyService,
  tenantId: string,
): Promise<{ name: string; zone: string; to: Recipient[] }> {
  return tenancy.withTenantTx({ tenantId }, async (trx) => {
    const org = await trx.tenant.findFirst({ select: { name: true } });
    const ids = await usersWithPermission(trx, 'organisation:manage');
    const users =
      ids.length === 0
        ? []
        : await trx.user_account.findMany({
            where: { id: { in: ids } },
            select: { id: true, email: true },
            orderBy: { created_at: 'asc' },
          });
    // ED-110: these mails skip the mail job, so its rule is applied here
    const demo = await isSalesDemoTenant(trx, tenantId);
    const ownerEmail = demo ? await salesDemoOwnerEmail(trx) : null;
    const to: Recipient[] = [];
    for (const u of users) {
      if (demo && !salesDemoAllows(u.email, ownerEmail)) continue;
      const regional = await recipientRegional(trx, { userId: u.id });
      to.push({ email: u.email, language: regional.language, locale: regional.locale });
    }
    return { name: org?.name ?? '', zone: await tenantTimeZone(trx), to };
  });
}

/**
 * Mails the organisation's Administrators about its cancellation (M6-TOPS-02, ED-94), each in their own language
 * (six languages, `mail/i18n.ts` keys `lifecycle.*`): when it was cancelled, the day everything is deleted, and how to
 * get a copy of the data (write to the support address: we send the archive of Settings > Data export, made with
 * `tenant:export`; the organisation can no longer sign in to make one itself). Control-plane mails: the
 * organisation's own mail queue is not served while it is inactive, so they go to the transport at once, after the
 * change committed. Returns how many Administrators there are and how many mails were delivered (a failure is logged
 * by the mailer).
 */
export async function mailLifecycleNotice(
  deps: { tenancy: TenancyService; mailer: Pick<ControlPlaneMailer, 'send'>; supportEmail: string },
  tenantId: string,
  notice: LifecycleNotice,
  at: { cancelledAt: Date; purgeAfter: Date },
): Promise<{ recipients: number; sent: number }> {
  const { name, zone, to } = await administrators(deps.tenancy, tenantId);
  let sent = 0;
  for (const r of to) {
    const t = mailText(r.language);
    const vars = {
      organisation: name.slice(0, 120),
      cancelledOn: mailDay(at.cancelledAt, zone, r.locale),
      purgeOn: mailDay(at.purgeAfter, zone, r.locale),
      supportEmail: deps.supportEmail,
    };
    const key = notice === 'cancelled' ? 'lifecycle.cancelled' : 'lifecycle.purge-soon';
    const ok = await deps.mailer.send(r.email, {
      title: t(`${key}.title`, vars),
      body: t(`${key}.body`, vars),
      items: [t('lifecycle.export', vars), t('lifecycle.mistake', vars)],
      language: r.language,
    });
    if (ok) sent += 1;
  }
  return { recipients: to.length, sent };
}
