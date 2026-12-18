'use client';

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CreditCard,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import {
  paymentProvidersApi,
  type PaymentProvider,
  type PaymentProviderList,
  type PaymentRouting,
  type PaymentRoutingRuleInput,
} from '@/lib/operator/payment-providers';
import {
  offeredFor,
  routingWarnings,
  type RoutingWarning,
  type RuleWarning,
} from '@/lib/operator/routing-warnings';
import { useOperatorSession } from '@/lib/operator/session';
import {
  AddProviderDialog,
  ChangeKeysDialog,
  RemoveProviderDialog,
  RenameProviderDialog,
  secretLabel,
} from './provider-dialogs';

/**
 * Operator console -> Payment providers (ED-85): the provider accounts that only receive payments (Razorpay now;
 * Cashfree, PayU, Paddle and Stripe), each with its mode, status, public key id, secrets by their last 4 characters,
 * the last connection test and what uses it; an Actions menu per row (Test connection, Enable, Disable, Change
 * keys with the authenticator code, Rename, Copy webhook URL, Remove); Add provider in three steps; and the
 * routing rules that choose the provider of a new checkout.
 */
export function PaymentProvidersScreen() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const [list, setList] = useState<PaymentProviderList | null>(null);
  const [routing, setRouting] = useState<PaymentRouting | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [keysOf, setKeysOf] = useState<PaymentProvider | null>(null);
  const [renameOf, setRenameOf] = useState<PaymentProvider | null>(null);
  const [removeOf, setRemoveOf] = useState<PaymentProvider | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  /** A 401 means the operator session ended: back to the sign-in. Returns whether it was one. */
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
    Promise.all([
      paymentProvidersApi.list(controller.signal),
      paymentProvidersApi.routing(controller.signal),
    ])
      .then(([providers, rules]) => {
        setList(providers);
        setRouting(rules);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setLoadError(true);
      });
    return () => controller.abort();
  }, [reload, sessionEnded]);

  const providers = useMemo(() => list?.data ?? [], [list]);

  const replace = useCallback((updated: PaymentProvider) => {
    setList((current) =>
      current
        ? {
            ...current,
            data: current.data.some((p) => p.id === updated.id)
              ? current.data.map((p) => (p.id === updated.id ? updated : p))
              : [...current.data, updated],
          }
        : current,
    );
    // the routing rules show each provider's name and status
    setRouting((current) =>
      current
        ? {
            ...current,
            rules: current.rules.map((r) =>
              r.provider_id === updated.id
                ? { ...r, provider_label: updated.label, provider_status: updated.status }
                : r,
            ),
          }
        : current,
    );
  }, []);

  const failToast = useCallback(
    (err: unknown) => {
      const ui = toOperatorError(err);
      if (sessionEnded(ui)) return;
      toast({ variant: 'danger', title: uiErrorText(t, ui), requestId: ui.requestId });
    },
    [sessionEnded, t, toast],
  );

  const runTest = useCallback(
    async (provider: PaymentProvider) => {
      setWorking(provider.id);
      try {
        const tested = await paymentProvidersApi.test(provider.id);
        replace(tested);
        if (tested.last_test?.ok) {
          toast({
            variant: 'success',
            title: t('operatorPayments.toasts.testPassed', { name: tested.label }),
          });
        } else {
          toast({
            variant: 'danger',
            title: t('operatorPayments.toasts.testFailed', {
              name: tested.label,
              error: tested.last_test?.error ?? '',
            }),
          });
        }
      } catch (err) {
        failToast(err);
      } finally {
        setWorking(null);
      }
    },
    [failToast, replace, t, toast],
  );

  const setEnabled = useCallback(
    async (provider: PaymentProvider, enable: boolean) => {
      setWorking(provider.id);
      try {
        const updated = enable
          ? await paymentProvidersApi.enable(provider.id)
          : await paymentProvidersApi.disable(provider.id);
        replace(updated);
        toast({
          variant: 'success',
          title: t(
            enable ? 'operatorPayments.toasts.enabled' : 'operatorPayments.toasts.disabled',
            {
              name: updated.label,
            },
          ),
        });
      } catch (err) {
        const ui = toOperatorError(err);
        if (sessionEnded(ui)) return;
        toast({
          variant: 'danger',
          title:
            enable && ui.status === 409
              ? t('operatorPayments.enableNeedsTest')
              : uiErrorText(t, ui),
          requestId: ui.requestId,
        });
      } finally {
        setWorking(null);
      }
    },
    [replace, sessionEnded, t, toast],
  );

  const copyWebhook = useCallback(
    async (provider: PaymentProvider) => {
      const ok = await copyText(provider.webhook_url);
      toast(
        ok
          ? { variant: 'success', title: t('operatorPayments.toasts.webhookCopied') }
          : { variant: 'danger', title: t('operatorPayments.toasts.copyFailed') },
      );
    },
    [t, toast],
  );

  const columns = useMemo<DataTableColumn<PaymentProvider>[]>(
    () => [
      {
        id: 'provider',
        header: t('operatorPayments.columns.provider'),
        cell: (p) => (
          <span className="flex flex-col py-1">
            <span className="font-medium">{p.label}</span>
            <span className="text-xs text-muted">
              {t(`operatorPayments.kinds.${p.kind}`)}
              {p.settings.method ? ` · ${t(`operatorPayments.methods.${p.settings.method}`)}` : ''}
            </span>
            {/* 0.8.2: the currencies new checkouts may go through it in */}
            <span className="text-xs text-muted" data-testid="provider-currencies">
              {t('operatorPayments.currenciesList', {
                list: (p.settings.currencies ?? ['INR']).join(', '),
              })}
            </span>
            {p.kind === 'paddle' ? (
              // ED-89: the products of our plans, prepared at Paddle by Test connection
              <span className="text-xs text-muted" data-testid="provider-paddle-products">
                {t(
                  p.settings.product_ids
                    ? 'operatorPayments.paddleProductsReady'
                    : 'operatorPayments.paddleProductsMissing',
                )}
              </span>
            ) : null}
            {p.kind === 'stripe' ? (
              // ED-99: the products prepared by Test connection, the account's country, Stripe Tax on or off
              <span className="text-xs text-muted" data-testid="provider-stripe-details">
                {t(
                  p.settings.product_ids
                    ? 'operatorPayments.stripeProductsReady'
                    : 'operatorPayments.stripeProductsMissing',
                )}
                {p.settings.account_country
                  ? ` · ${t('operatorPayments.stripeAccount', { country: p.settings.account_country })}`
                  : ''}
                {` · ${t(p.settings.stripe_tax ? 'operatorPayments.stripeTaxOn' : 'operatorPayments.stripeTaxOff')}`}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'mode',
        header: t('operatorPayments.columns.mode'),
        cell: (p) => (
          <Badge tone={p.mode === 'live' ? 'primary' : 'warning'}>
            {t(`operatorPayments.modes.${p.mode}`)}
          </Badge>
        ),
      },
      {
        id: 'status',
        header: t('operatorPayments.columns.status'),
        cell: (p) => (
          <Badge
            tone={p.status === 'enabled' ? 'success' : 'neutral'}
            data-testid="provider-status"
          >
            {t(`operatorPayments.statuses.${p.status}`)}
          </Badge>
        ),
      },
      {
        id: 'key',
        header: t('operatorPayments.columns.keyId'),
        cell: (p) => <span className="font-tag text-sm">{p.key_id ?? '-'}</span>,
      },
      {
        id: 'secrets',
        header: t('operatorPayments.columns.secrets'),
        cell: (p) => (
          <ul className="flex flex-col py-1 text-sm">
            {p.secrets.map((s) => (
              <li key={s.name} className="whitespace-nowrap">
                <span className="text-muted">
                  {t('operatorPayments.secretName', { name: secretLabel(t, s.name) })}
                </span>{' '}
                {s.set ? (
                  <span className="font-tag">
                    {t('operatorPayments.secretMasked', { last4: s.last4 ?? '' })}
                  </span>
                ) : (
                  <span className="text-muted">{t('operatorPayments.secretNotSet')}</span>
                )}
              </li>
            ))}
          </ul>
        ),
      },
      {
        id: 'lastTest',
        header: t('operatorPayments.columns.lastTest'),
        cell: (p) =>
          !p.last_test ? (
            <span className="text-sm text-muted">{t('operatorPayments.lastTest.never')}</span>
          ) : p.last_test.ok ? (
            <span className="text-sm text-success-text" data-testid="provider-last-test">
              {t('operatorPayments.lastTest.passed', { date: formatDateTime(p.last_test.at) })}
            </span>
          ) : (
            <span className="flex max-w-64 flex-col py-1 text-sm" data-testid="provider-last-test">
              <span className="text-danger-text">
                {t('operatorPayments.lastTest.failed', { date: formatDateTime(p.last_test.at) })}
              </span>
              {p.last_test.error ? (
                <span className="whitespace-normal text-muted">{p.last_test.error}</span>
              ) : null}
            </span>
          ),
      },
      {
        id: 'usage',
        header: t('operatorPayments.columns.usage'),
        cell: (p) => <UsageText usage={p.usage} />,
      },
      {
        id: 'actions',
        header: t('operatorPayments.columns.actions'),
        srOnlyHeader: true,
        align: 'end',
        cell: (p) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                icon={MoreHorizontal}
                label={t('operatorPayments.actions.menuNamed', { name: p.label })}
                size="icon-sm"
                disabled={working === p.id}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void runTest(p)}>
                {t('operatorPayments.actions.test')}
              </DropdownMenuItem>
              {p.status === 'enabled' ? (
                <DropdownMenuItem onSelect={() => void setEnabled(p, false)}>
                  {t('operatorPayments.actions.disable')}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => void setEnabled(p, true)}>
                  {t('operatorPayments.actions.enable')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setKeysOf(p)}>
                {t('operatorPayments.actions.changeKeys')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setRenameOf(p)}>
                {t('operatorPayments.actions.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyWebhook(p)}>
                {t('operatorPayments.actions.copyWebhook')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-danger-text" onSelect={() => setRemoveOf(p)}>
                {t('operatorPayments.actions.remove')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [t, formatDateTime, working, runTest, setEnabled, copyWebhook],
  );

  return (
    <>
      <PageTitle title={t('operatorPayments.title')} />
      <PageHeader
        title={t('operatorPayments.title')}
        description={t('operatorPayments.description')}
        actions={
          <Button variant="primary" onClick={() => setAdding(true)} disabled={!list}>
            <Plus aria-hidden className="size-4" />
            {t('operatorPayments.add')}
          </Button>
        }
      />
      {loadError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operatorPayments.loadFailed')}
        </Banner>
      ) : (
        <div className="flex flex-col gap-6">
          <DataTable
            label={t('operatorPayments.tableLabel')}
            columns={columns}
            rows={providers}
            getRowId={(p) => p.id}
            loading={!list}
            empty={
              <EmptyState
                icon={CreditCard}
                title={t('operatorPayments.emptyTitle')}
                description={t('operatorPayments.emptyDescription')}
              />
            }
          />
          {routing && list ? (
            <RoutingEditor
              routing={routing}
              providers={providers}
              onSaved={setRouting}
              onSessionEnded={sessionEnded}
            />
          ) : null}
        </div>
      )}
      {list ? (
        <AddProviderDialog
          open={adding}
          kinds={list.kinds}
          providers={providers}
          onClose={() => setAdding(false)}
          onAdded={(provider) => replace(provider)}
          onTest={(provider) => {
            setAdding(false);
            void runTest(provider);
          }}
          onSessionEnded={sessionEnded}
        />
      ) : null}
      <ChangeKeysDialog
        provider={keysOf}
        kinds={list?.kinds ?? []}
        onClose={() => setKeysOf(null)}
        onChanged={(provider) => {
          setKeysOf(null);
          replace(provider);
          toast({
            variant: 'success',
            title: t('operatorPayments.toasts.keysChanged', { name: provider.label }),
          });
        }}
        onSessionEnded={sessionEnded}
      />
      <RenameProviderDialog
        provider={renameOf}
        kinds={list?.kinds ?? []}
        onClose={() => setRenameOf(null)}
        onRenamed={(provider) => {
          setRenameOf(null);
          replace(provider);
          toast({
            variant: 'success',
            title: t('operatorPayments.toasts.renamed', { name: provider.label }),
          });
        }}
        onSessionEnded={sessionEnded}
      />
      <RemoveProviderDialog
        provider={removeOf}
        onClose={() => setRemoveOf(null)}
        onRemoved={(provider) => {
          setRemoveOf(null);
          setList((current) =>
            current
              ? { ...current, data: current.data.filter((p) => p.id !== provider.id) }
              : current,
          );
          // its routing rules go too
          setRouting((current) =>
            current
              ? { ...current, rules: current.rules.filter((r) => r.provider_id !== provider.id) }
              : current,
          );
          toast({
            variant: 'success',
            title: t('operatorPayments.toasts.removed', { name: provider.label }),
          });
        }}
        onDisable={(provider) => {
          setRemoveOf(null);
          void setEnabled(provider, false);
        }}
        onSessionEnded={sessionEnded}
      />
    </>
  );
}

/** "2 subscriptions · 2 saved payment methods · 1 pending payment", or "Not used yet". */
function UsageText({ usage }: { usage: PaymentProvider['usage'] }) {
  const { t } = useI18n();
  const parts = [
    usage.subscriptions
      ? t('operatorPayments.usage.subscriptions', { count: usage.subscriptions })
      : null,
    usage.mandates ? t('operatorPayments.usage.mandates', { count: usage.mandates }) : null,
    usage.pending_payments
      ? t('operatorPayments.usage.pending', { count: usage.pending_payments })
      : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) {
    return <span className="text-sm text-muted">{t('operatorPayments.usage.none')}</span>;
  }
  return (
    <ul className="flex flex-col py-1 text-sm">
      {parts.map((p) => (
        <li key={p} className="whitespace-nowrap">
          {p}
        </li>
      ))}
    </ul>
  );
}

const ANY = '__any';
/** The currencies of a rule's list besides the priced ones: the plans' default currencies (ED-88). */
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'];
const COUNTRY = /^[A-Z]{2}$/;

interface DraftRule extends PaymentRoutingRuleInput {
  /** A stable key for React while rules move up and down. */
  key: number;
}

let draftKeys = 0;
const toDraft = (routing: PaymentRouting): DraftRule[] =>
  routing.rules
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((r) => ({
      key: ++draftKeys,
      provider_id: r.provider_id,
      currency: r.currency,
      country: r.country,
    }));
const same = (a: DraftRule[], b: DraftRule[]) =>
  a.length === b.length &&
  a.every(
    (r, i) =>
      r.provider_id === b[i]!.provider_id &&
      (r.currency ?? null) === (b[i]!.currency ?? null) &&
      (r.country ?? null) === (b[i]!.country ?? null),
  );

/**
 * The availability list (ED-88; the routing rules of ED-85): which providers a new checkout offers the customer, by
 * currency and country, in this order (the first preselected). Move up and down, add, remove, then Save (the whole
 * list is replaced). A disabled provider's rule is skipped. The preview shows what one customer would be offered.
 */
function RoutingEditor({
  routing,
  providers,
  onSaved,
  onSessionEnded,
}: {
  routing: PaymentRouting;
  providers: PaymentProvider[];
  onSaved: (routing: PaymentRouting) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const [saved, setSaved] = useState(() => toDraft(routing));
  const [draft, setDraft] = useState(saved);
  const [source, setSource] = useState(routing);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (routing !== source) {
    // saved here or changed by a provider's removal: start again from what the server has
    const next = toDraft(routing);
    setSource(routing);
    setSaved(next);
    setDraft(next);
    setErrors({});
  }
  const dirty = !same(draft, saved);
  // 0.7.2: plain warnings as the rules are edited (never blocking Save)
  const priced = routing.priced_currencies;
  const warnings = useMemo(
    () => routingWarnings(draft, providers, priced ?? []),
    [draft, providers, priced],
  );
  const ruleWarningText = (w: RuleWarning): string => {
    switch (w.kind) {
      case 'redundant':
        return t('operatorPayments.routing.warnings.redundant', { position: w.by + 1 });
      case 'disabled':
        return t('operatorPayments.routing.warnings.disabled', {
          provider: w.provider ?? t('operatorPayments.routing.warnings.thisProvider'),
        });
      case 'unpriced':
        return t('operatorPayments.routing.warnings.unpriced', { currency: w.currency });
      case 'not_accepted':
        return t('operatorPayments.routing.warnings.notAccepted', {
          provider: w.provider,
          currency: w.currency,
        });
    }
  };
  const generalWarningText = (w: RoutingWarning): string => {
    switch (w.kind) {
      case 'uncovered':
        return t('operatorPayments.routing.warnings.uncovered', { currency: w.currency });
      case 'no_provider':
        return t('operatorPayments.routing.warnings.noProvider', { currency: w.currency });
      case 'partly_covered':
        return t('operatorPayments.routing.warnings.partlyCovered', {
          currency: w.currency,
          countries: w.countries.join(', '),
        });
    }
  };

  const update = (index: number, patch: Partial<PaymentRoutingRuleInput>) =>
    setDraft((rules) => rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const move = (index: number, by: -1 | 1) =>
    setDraft((rules) => {
      const next = rules.slice();
      const [rule] = next.splice(index, 1);
      next.splice(index + by, 0, rule!);
      return next;
    });
  const add = () => {
    const provider = providers.find((p) => p.status === 'enabled') ?? providers[0];
    if (!provider) return;
    setDraft((rules) => [
      ...rules,
      { key: ++draftKeys, provider_id: provider.id, currency: null, country: null },
    ]);
  };

  const save = async () => {
    const found: Record<string, string> = {};
    draft.forEach((r, i) => {
      if (r.country && !COUNTRY.test(r.country))
        found[`${i}.country`] = t('operatorPayments.routing.countryInvalid');
    });
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const next = await paymentProvidersApi.setRouting(
        draft.map((r) => ({
          provider_id: r.provider_id,
          currency: r.currency || null,
          country: r.country || null,
        })),
      );
      onSaved(next);
      toast({ variant: 'success', title: t('operatorPayments.routing.saved') });
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      const byField: Record<string, string> = {};
      for (const fe of ui.fieldErrors) {
        const m = /^\/rules\/(\d+)\/(\w+)/.exec(fe.pointer);
        if (m) byField[`${m[1]}.${m[2]}`] ??= fe.message;
      }
      setErrors(byField);
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  const providerOptions = providers.map((p) => ({
    value: p.id,
    label:
      p.status === 'enabled'
        ? p.label
        : `${p.label} (${t('operatorPayments.routing.disabledProvider')})`,
  }));

  return (
    <section
      aria-labelledby="payment-routing"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="payment-routing"
    >
      <div className="flex flex-col gap-1">
        <h2 id="payment-routing" className="text-lg font-semibold text-text">
          {t('operatorPayments.routing.title')}
        </h2>
        <p className="text-base text-muted">{t('operatorPayments.routing.description')}</p>
        {routing.updated_at ? (
          <p className="text-sm text-muted">
            {t('operatorPayments.routing.updated', {
              date: formatDateTime(routing.updated_at),
              who: routing.updated_by ?? '-',
            })}
          </p>
        ) : null}
      </div>
      {draft.length === 0 ? (
        <p className="text-base text-muted" data-testid="routing-empty">
          {t('operatorPayments.routing.noRules')}
        </p>
      ) : (
        <ol aria-label={t('operatorPayments.routing.listLabel')} className="flex flex-col gap-2">
          {draft.map((rule, index) => {
            const position = index + 1;
            const countryError = errors[`${index}.country`];
            const providerError = errors[`${index}.provider_id`];
            const ruleWarnings = warnings.rules[index] ?? [];
            const currencyOptions = [
              { value: ANY, label: t('operatorPayments.routing.anyCurrency') },
              ...[
                ...new Set([
                  ...(priced ?? []),
                  ...CURRENCIES,
                  ...(rule.currency ? [rule.currency] : []),
                ]),
              ].map((c) => ({ value: c, label: c })),
            ];
            return (
              <li
                key={rule.key}
                className={cn(
                  'flex flex-col gap-2 rounded-md border p-3 md:flex-row md:flex-wrap md:items-start md:gap-3',
                  ruleWarnings.length > 0 ? 'border-warning' : 'border-border',
                )}
                data-testid="routing-rule"
              >
                <span className="min-w-16 pt-2 text-sm font-medium text-muted">
                  {t('operatorPayments.routing.position', { position })}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Select
                    aria-label={`${t('operatorPayments.routing.provider')}, ${t('operatorPayments.routing.position', { position })}`}
                    value={rule.provider_id}
                    invalid={!!providerError}
                    onValueChange={(v) => update(index, { provider_id: v })}
                    options={providerOptions}
                  />
                  {providerError ? (
                    <span className="text-sm text-danger-text">{providerError}</span>
                  ) : null}
                </div>
                <div className="w-full md:w-40">
                  <Select
                    aria-label={`${t('operatorPayments.routing.currency')}, ${t('operatorPayments.routing.position', { position })}`}
                    value={rule.currency ?? ANY}
                    onValueChange={(v) => update(index, { currency: v === ANY ? null : v })}
                    options={currencyOptions}
                  />
                </div>
                <div className="flex w-full flex-col gap-1 md:w-40">
                  <Input
                    aria-label={`${t('operatorPayments.routing.country')}, ${t('operatorPayments.routing.position', { position })}`}
                    placeholder={t('operatorPayments.routing.anyCountry')}
                    maxLength={2}
                    className="font-tag"
                    value={rule.country ?? ''}
                    invalid={!!countryError}
                    onChange={(e) =>
                      update(index, {
                        country: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') || null,
                      })
                    }
                  />
                  {countryError ? (
                    <span className="text-sm text-danger-text">{countryError}</span>
                  ) : null}
                </div>
                <div className="flex gap-1">
                  <IconButton
                    icon={ArrowUp}
                    label={t('operatorPayments.routing.moveUp', { position })}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <IconButton
                    icon={ArrowDown}
                    label={t('operatorPayments.routing.moveDown', { position })}
                    disabled={index === draft.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <IconButton
                    icon={Trash2}
                    label={t('operatorPayments.routing.remove', { position })}
                    onClick={() => setDraft((rules) => rules.filter((_, i) => i !== index))}
                  />
                </div>
                {ruleWarnings.length > 0 ? (
                  <ul
                    className="flex flex-col gap-1 md:basis-full"
                    data-testid="routing-rule-warnings"
                  >
                    {ruleWarnings.map((w) => (
                      <li
                        key={w.kind}
                        className="flex items-start gap-1.5 text-sm text-warning-text"
                      >
                        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                        <span>{ruleWarningText(w)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <OfferedPreview rules={draft} providers={providers} currencies={priced ?? []} />
      {warnings.general.length > 0 ? (
        <Banner tone="warning">
          <span className="flex flex-col gap-1" data-testid="routing-warnings">
            {warnings.general.map((w) => (
              <span key={`${w.kind}:${w.currency}`}>{generalWarningText(w)}</span>
            ))}
          </span>
        </Banner>
      ) : null}
      {formError ? (
        <p role="alert" className="text-sm text-danger-text">
          {t('operatorPayments.routing.saveFailed')} {uiErrorText(t, formError)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={add} disabled={providers.length === 0}>
          <Plus aria-hidden className="size-4" />
          {t('operatorPayments.routing.add')}
        </Button>
        {providers.length === 0 ? (
          <span className="text-sm text-muted">{t('operatorPayments.routing.noProviders')}</span>
        ) : null}
        <div className="flex-1" />
        {dirty ? (
          <>
            <span className="text-sm text-muted" data-testid="routing-unsaved">
              {t('operatorPayments.routing.unsaved')}
            </span>
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(saved);
                setErrors({});
                setFormError(null);
              }}
            >
              {t('operatorPayments.routing.reset')}
            </Button>
          </>
        ) : null}
        <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>
          {dirty ? null : <Check aria-hidden className="size-4" />}
          {t('operatorPayments.routing.save')}
        </Button>
      </div>
    </section>
  );
}

/**
 * What one customer would be offered (ED-88): the paying country and currency chosen here, the providers in the order
 * the checkout lists them, the first preselected. Follows the unsaved draft.
 */
function OfferedPreview({
  rules,
  providers,
  currencies,
}: {
  rules: readonly PaymentRoutingRuleInput[];
  providers: PaymentProvider[];
  currencies: readonly string[];
}) {
  const { t } = useI18n();
  const [country, setCountry] = useState('IN');
  const [currency, setCurrency] = useState(currencies[0] ?? 'INR');
  const valid = COUNTRY.test(country);
  const offered = valid ? offeredFor(rules, providers, currency, country) : [];
  const options = [...new Set([...currencies, ...CURRENCIES])].map((c) => ({
    value: c,
    label: c,
  }));
  return (
    <div className="flex flex-col gap-2 rounded-md bg-sunken p-3" data-testid="routing-preview">
      <p className="text-sm font-medium text-text">{t('operatorPayments.routing.preview.title')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={t('operatorPayments.routing.preview.country')}
          maxLength={2}
          className="w-20 font-tag"
          value={country}
          onChange={(e) => setCountry(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
        />
        <div className="w-32">
          <Select
            aria-label={t('operatorPayments.routing.preview.currency')}
            value={currency}
            onValueChange={setCurrency}
            options={options}
          />
        </div>
        <span className="text-sm text-muted">{t('operatorPayments.routing.preview.offered')}</span>
      </div>
      {offered.length === 0 ? (
        <p className="text-sm text-warning-text" data-testid="routing-preview-none">
          {valid
            ? t('operatorPayments.routing.preview.none')
            : t('operatorPayments.routing.countryInvalid')}
        </p>
      ) : (
        <ol className="flex flex-wrap gap-2" data-testid="routing-preview-list">
          {offered.map((p, i) => (
            <li key={p.id}>
              <Badge tone={i === 0 ? 'primary' : 'neutral'}>
                {i === 0
                  ? t('operatorPayments.routing.preview.preselected', { provider: p.label })
                  : p.label}
              </Badge>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
