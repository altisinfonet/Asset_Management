'use client';

import { CircleCheck, CircleX, EyeOff, Filter } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { useI18n } from '@/i18n';
import type { TranslationKey } from '@/i18n/messages/en';
import { diffRows, diffValue, type DiffValue } from '@/lib/audit/diff';
import type { OperatorAuditEvent } from '@/lib/operator/api';
import { actionLabel } from '@/lib/operator/audit-labels';

/** The detail fields the console names in words (`operator.audit.detail.*`); any other shows its own name. */
const DETAIL_NAMES = [
  'reason',
  'error',
  'session_id',
  'level',
  'expires_at',
  'end_reason',
  'grant_id',
  'method',
  'path',
  'status',
  'refused',
  'note',
  'name',
  'slug',
  'owner_email',
  'plan_key',
  'payment',
  'asset_limit',
  'user_limit',
  'addons',
  'contract_start',
  'contract_end',
  'grace_days',
  'storage_limit_bytes',
  'audit_retention_months',
  'days_left',
  'subscription_id',
  'requests_per_minute',
  'changed',
  'host',
] as const;

/** The detail fields shown first, in this order (a support request's method, path and status lead). */
const ORDER: readonly string[] = DETAIL_NAMES;

const PLANS = ['free', 'starter', 'pro', 'enterprise'] as const;
const PAYMENTS = ['card', 'invoiced', 'none'] as const;

/** A plan's key, payment and add-ons in the console's own words ("starter" -> "Starter"). */
export function valueInWords(
  t: (key: TranslationKey) => string,
  field: string,
  text: string,
): string {
  if (field === 'plan_key' && (PLANS as readonly string[]).includes(text)) {
    return t(`operatorPlan.plans.${text as (typeof PLANS)[number]}`);
  }
  if (field === 'payment' && (PAYMENTS as readonly string[]).includes(text)) {
    return t(`operatorPlan.payments.${text as (typeof PAYMENTS)[number]}`);
  }
  if (field === 'addons') {
    try {
      const addons: unknown = JSON.parse(text);
      if (Array.isArray(addons)) {
        return addons.map((a) => (a === 'saml' ? t('operatorPlan.saml') : String(a))).join(', ');
      }
    } catch {
      // not JSON: shown as it is
    }
  }
  return text;
}

function Value({ value, field }: { value: DiffValue; field?: string }) {
  const { t } = useI18n();
  if (value.kind === 'hidden') {
    return (
      <Badge tone="warning" icon={EyeOff} data-testid="op-audit-hidden">
        {t('operator.audit.drawer.hidden')}
      </Badge>
    );
  }
  if (value.kind === 'none') return null;
  if (value.text === '')
    return <span className="text-muted">{t('operator.audit.drawer.empty')}</span>;
  const text = field ? valueInWords(t, field, value.text) : value.text;
  if (text === '') return <span className="text-muted">{t('operator.audit.drawer.empty')}</span>;
  return <span className="break-words whitespace-pre-wrap">{text}</span>;
}

function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'flex flex-col gap-0.5 sm:col-span-2' : 'flex flex-col gap-0.5'}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-base break-words">{children}</dd>
    </div>
  );
}

/** The detail of an entry as rows: before / after as a change table, every other field by name. */
export function detailSections(detail: Record<string, unknown>) {
  const changes =
    detail.before !== undefined || detail.after !== undefined
      ? diffRows({ before: detail.before ?? null, after: detail.after ?? null })
      : [];
  const fields = Object.keys(detail)
    .filter((key) => key !== 'before' && key !== 'after')
    .sort((a, b) => {
      const ia = ORDER.indexOf(a);
      const ib = ORDER.indexOf(b);
      return (ia < 0 ? ORDER.length : ia) - (ib < 0 ? ORDER.length : ib);
    })
    .map((field) => ({ field, value: diffValue(field, true, detail[field]) }));
  return { changes, fields };
}

/**
 * The details of one operator audit entry (like the organisation's audit log drawer): when, who, which
 * organisation, the action in words and its code, the outcome, where it came from (IP, browser, request id), and
 * what it recorded: a plan change as before / after, a reason, a support session's id, level, reason and end, a
 * support request's method, path and status. A secret is never shown: the API redacts the detail, and any value
 * under a secret's name is shown as "Hidden" here as well.
 */
export function OperatorAuditDrawer({
  event,
  onClose,
  onShowSession,
}: {
  event: OperatorAuditEvent | null;
  onClose: () => void;
  onShowSession: (sessionId: string) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const { changes, fields } = event ? detailSections(event.detail) : { changes: [], fields: [] };
  const hasHidden =
    changes.some((r) => r.before.kind === 'hidden' || r.after.kind === 'hidden') ||
    fields.some((f) => f.value.kind === 'hidden');
  const sessionId =
    event?.action.startsWith('operator.support.') && typeof event.detail.session_id === 'string'
      ? event.detail.session_id
      : null;
  const name = (field: string) =>
    (DETAIL_NAMES as readonly string[]).includes(field)
      ? t(`operator.audit.detail.${field}` as TranslationKey)
      : field;

  return (
    <Drawer open={event !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent aria-describedby={undefined} data-testid="op-audit-drawer">
        {event ? (
          <>
            <DrawerHeader>
              <DrawerTitle>{actionLabel(t, event.action, event)}</DrawerTitle>
              <DrawerDescription className="font-mono">{event.action}</DrawerDescription>
            </DrawerHeader>
            <DrawerBody className="flex flex-col gap-5">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Fact label={t('operator.audit.drawer.when')}>
                  {formatDateTime(event.at, { timeStyle: 'medium' })}
                </Fact>
                <Fact label={t('operator.audit.drawer.operator')}>
                  {event.operator_email ?? t('operator.audit.none')}
                </Fact>
                <Fact label={t('operator.audit.drawer.organisation')}>
                  {event.organisation_name ??
                    (event.organisation_id ? (
                      <span className="font-mono text-sm">{event.organisation_id}</span>
                    ) : (
                      t('operator.audit.none')
                    ))}
                </Fact>
                <Fact label={t('operator.audit.drawer.outcome')}>
                  {event.outcome === 'succeeded' ? (
                    <Badge tone="success" icon={CircleCheck}>
                      {t('operator.audit.outcome.succeeded')}
                    </Badge>
                  ) : (
                    <Badge tone="danger" icon={CircleX}>
                      {t('operator.audit.outcome.failed')}
                    </Badge>
                  )}
                </Fact>
                <Fact label={t('operator.audit.drawer.ip')}>
                  <span className="font-mono text-sm">{event.ip ?? t('operator.audit.none')}</span>
                </Fact>
                <Fact label={t('operator.audit.drawer.requestId')}>
                  <span className="font-mono text-sm">
                    {event.request_id ?? t('operator.audit.none')}
                  </span>
                </Fact>
                <Fact label={t('operator.audit.drawer.userAgent')} wide>
                  <span className="text-sm">{event.user_agent ?? t('operator.audit.none')}</span>
                </Fact>
              </dl>

              {changes.length > 0 ? (
                <section aria-labelledby="op-audit-changes" className="flex flex-col gap-2">
                  <h3 id="op-audit-changes" className="text-base font-semibold">
                    {t('operator.audit.drawer.changes')}
                  </h3>
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full table-fixed text-sm" data-testid="op-audit-diff">
                      <thead>
                        <tr className="border-b border-border bg-sunken text-start text-muted">
                          <th scope="col" className="w-1/3 px-2 py-1.5 font-semibold">
                            {t('operator.audit.drawer.field')}
                          </th>
                          <th scope="col" className="px-2 py-1.5 font-semibold">
                            {t('operator.audit.drawer.before')}
                          </th>
                          <th scope="col" className="px-2 py-1.5 font-semibold">
                            {t('operator.audit.drawer.after')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {changes.map((row) => (
                          <tr key={row.field} className="border-b border-border last:border-b-0">
                            <th
                              scope="row"
                              className="px-2 py-1.5 text-start align-top font-normal break-words"
                            >
                              {name(row.field)}
                            </th>
                            <td className="bg-danger-subtle/40 px-2 py-1.5 align-top">
                              <Value value={row.before} field={row.field} />
                            </td>
                            <td className="bg-success-subtle/40 px-2 py-1.5 align-top">
                              <Value value={row.after} field={row.field} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              <section aria-labelledby="op-audit-details" className="flex flex-col gap-2">
                <h3 id="op-audit-details" className="text-base font-semibold">
                  {t('operator.audit.drawer.details')}
                </h3>
                {fields.length === 0 ? (
                  <p className="text-base text-muted">{t('operator.audit.drawer.noDetails')}</p>
                ) : (
                  <dl className="flex flex-col gap-2" data-testid="op-audit-details">
                    {fields.map((d) => (
                      <div key={d.field} className="grid grid-cols-[minmax(0,1fr)_2fr] gap-2">
                        <dt className="text-sm break-words text-muted">{name(d.field)}</dt>
                        <dd
                          className={
                            d.field === 'path' || d.field.endsWith('_id')
                              ? 'font-mono text-sm break-all'
                              : 'text-sm'
                          }
                        >
                          <Value value={d.value} field={d.field} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>

              {hasHidden ? (
                <p className="text-sm text-muted">{t('operator.audit.drawer.hiddenHelp')}</p>
              ) : null}
            </DrawerBody>
            {sessionId ? (
              <DrawerFooter>
                <Button onClick={() => onShowSession(sessionId)}>
                  <Filter aria-hidden className="size-4" />
                  {t('operator.audit.drawer.showSession')}
                </Button>
              </DrawerFooter>
            ) : null}
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
