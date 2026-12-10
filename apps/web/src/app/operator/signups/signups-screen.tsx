'use client';

import { UserCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  operatorApi,
  toOperatorError,
  type OperatorFunnel,
  type OperatorSignupWaiting,
} from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { UnfinishedSignups } from './unfinished-signups';

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FUNNEL_DAYS = 30;
const FUNNEL_ORDER = [
  'signup_started',
  'email_verified',
  'organisation_created',
  'checkout_completed',
  'first_asset',
  'hundred_assets',
  'first_label_printed',
] as const;

/**
 * Operator console -> Sign-ups (M6-TOPS-01, decision 30, ED-78): the verified sign-ups whose email
 * already created a Free organisation, with "Approve second Free organisation" (the person gets a link
 * to finish by email), approving an email in advance, and the self-service funnel of the last 30 days.
 * Counts only; every approval is in the operator audit log.
 */
export function SignupsScreen() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const [rows, setRows] = useState<OperatorSignupWaiting[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [funnel, setFunnel] = useState<OperatorFunnel | null>(null);
  const [funnelError, setFunnelError] = useState(false);
  const [reload, setReload] = useState(0);
  const [approving, setApproving] = useState<string | null>(null);

  const sessionEnded = useCallback(
    (ui: UiError) => {
      if (ui.status !== 401) return false;
      ended();
      return true;
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .signupApprovals(controller.signal)
      .then((data) => {
        setRows(data);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setLoadError(true);
      });
    operatorApi
      .funnel(FUNNEL_DAYS, controller.signal)
      .then((data) => {
        setFunnel(data);
        setFunnelError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setFunnelError(true);
      });
    return () => controller.abort();
  }, [reload, sessionEnded]);

  const approve = useCallback(
    async (email: string, note?: string): Promise<UiError | null> => {
      setApproving(email);
      try {
        const approval = await operatorApi.approveSecondFree(email, note);
        toast({
          variant: 'success',
          title: approval.notified
            ? t('operatorPlan.signups.approvedNotified', { email })
            : t('operatorPlan.signups.approved', { email }),
        });
        setReload((n) => n + 1);
        return null;
      } catch (err) {
        const ui = toOperatorError(err);
        if (!sessionEnded(ui)) {
          toast({ variant: 'danger', title: uiErrorText(t, ui), requestId: ui.requestId });
        }
        return ui;
      } finally {
        setApproving(null);
      }
    },
    [t, toast, sessionEnded],
  );

  const columns = useMemo<DataTableColumn<OperatorSignupWaiting>[]>(
    () => [
      {
        id: 'person',
        header: t('operatorPlan.signups.columns.person'),
        sticky: true,
        cell: (row) => (
          <span className="flex flex-col">
            <span className="font-medium">{row.display_name}</span>
            <span className="text-sm text-muted">{row.email}</span>
          </span>
        ),
      },
      {
        id: 'organisation',
        header: t('operatorPlan.signups.columns.organisation'),
        cell: (row) => (
          <span className="flex flex-col">
            <span>{row.organisation_name}</span>
            {row.source === 'in_app' ? (
              <span className="text-sm text-muted">{t('operatorPlan.signups.fromApp')}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('operatorPlan.signups.columns.status'),
        cell: (row) => (
          <span className="flex flex-col gap-0.5">
            <Badge tone={row.status === 'approval_requested' ? 'warning' : 'neutral'}>
              {t(`operatorPlan.signups.status.${row.status}`)}
            </Badge>
            {(row.approval_requested_at ?? row.verified_at) ? (
              <span className="text-sm text-muted">
                {formatDateTime((row.approval_requested_at ?? row.verified_at)!)}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'free',
        header: t('operatorPlan.signups.columns.free'),
        cell: (row) => (
          <span className="flex flex-col text-sm">
            {row.free_organisations.map((o) => (
              <span key={o.id}>
                {o.name} <span className="font-tag text-muted">{o.slug}</span>
              </span>
            ))}
          </span>
        ),
      },
      {
        id: 'actions',
        header: t('operatorPlan.signups.columns.actions'),
        srOnlyHeader: true,
        align: 'end',
        cell: (row) => (
          <Button
            size="sm"
            variant="primary"
            loading={approving === row.email}
            onClick={() => void approve(row.email)}
            aria-label={t('operatorPlan.signups.approveNamed', { email: row.email })}
          >
            <UserCheck aria-hidden className="size-4" />
            {t('operatorPlan.signups.approve')}
          </Button>
        ),
      },
    ],
    [t, formatDateTime, approve, approving],
  );

  return (
    <>
      <PageTitle title={t('operatorPlan.signups.title')} />
      <PageHeader
        title={t('operatorPlan.signups.title')}
        description={t('operatorPlan.signups.description')}
      />
      <div className="flex flex-col gap-6">
        <section aria-labelledby="signup-funnel" className="flex flex-col gap-3">
          <h2 id="signup-funnel" className="text-base font-semibold text-text">
            {t('operatorPlan.signups.funnelTitle', { days: FUNNEL_DAYS })}
          </h2>
          {funnelError ? (
            <Banner tone="danger">{t('operatorPlan.signups.funnelFailed')}</Banner>
          ) : (
            <dl
              className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7"
              data-testid="signup-funnel"
            >
              {FUNNEL_ORDER.map((key) => (
                <div
                  key={key}
                  className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-3"
                >
                  <dt className="text-sm text-muted">{t(`operatorPlan.signups.funnel.${key}`)}</dt>
                  <dd className="text-xl font-semibold text-text tabular-nums">
                    {funnel ? formatNumber(funnel.counts[key]) : '-'}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section aria-labelledby="signup-waiting" className="flex flex-col gap-3">
          <h2 id="signup-waiting" className="sr-only">
            {t('operatorPlan.signups.tableLabel')}
          </h2>
          {loadError && !rows ? (
            <Banner
              tone="danger"
              action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
            >
              {t('operatorPlan.signups.loadFailed')}
            </Banner>
          ) : (
            <DataTable
              label={t('operatorPlan.signups.tableLabel')}
              columns={columns}
              rows={rows ?? []}
              getRowId={(row) => row.id}
              loading={rows === null}
              empty={
                <EmptyState
                  icon={UserCheck}
                  title={t('operatorPlan.signups.emptyTitle')}
                  description={t('operatorPlan.signups.emptyDescription')}
                />
              }
            />
          )}
        </section>

        <UnfinishedSignups onSessionEnded={sessionEnded} />

        <ApproveInAdvance busy={approving !== null} onApprove={approve} />
      </div>
    </>
  );
}

function ApproveInAdvance({
  busy,
  onApprove,
}: {
  busy: boolean;
  onApprove: (email: string, note?: string) => Promise<UiError | null>;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<UiError | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = email.trim();
    if (!EMAIL_SHAPE.test(value)) {
      setError(t('operatorPlan.signups.emailInvalid'));
      return;
    }
    setError(null);
    const result = await onApprove(value, note.trim() || undefined);
    setFailed(result);
    if (!result) {
      setEmail('');
      setNote('');
    }
  };

  return (
    <section
      aria-labelledby="signup-advance"
      className="flex max-w-2xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div>
        <h2 id="signup-advance" className="text-base font-semibold text-text">
          {t('operatorPlan.signups.advanceTitle')}
        </h2>
        <p className="text-base text-muted">{t('operatorPlan.signups.advanceDescription')}</p>
      </div>
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
        <Field label={t('operatorPlan.signups.email')} required error={error ?? undefined}>
          {(control) => (
            <Input
              {...control}
              type="email"
              name="approve_email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label={t('operatorPlan.signups.note')}>
          {(control) => (
            <Input
              {...control}
              name="approve_note"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <FormError message={failed ? uiErrorText(t, failed) : null} requestId={failed?.requestId} />
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {t('operatorPlan.signups.approveSubmit')}
          </Button>
        </div>
      </form>
    </section>
  );
}
