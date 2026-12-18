'use client';

import { AlertTriangle, Coins, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { CountrySelect } from '@/components/country-select';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { countryName } from '@/lib/country';
import { uiErrorText } from '@/lib/error-text';
import {
  formatPrice,
  moneyExample,
  moneyInputValue,
  moneyProblemText,
  parseMoney,
} from '@/lib/money';
import { toOperatorError } from '@/lib/operator/api';
import { type PriceCheck, priceChecks, REFERENCE_RATES_DATE } from '@/lib/operator/price-checks';
import {
  PRICE_SLOTS,
  priceIn,
  type PriceList,
  type PriceNotice,
  pricesApi,
  priceWarnings,
  type PriceWarning,
} from '@/lib/operator/prices';
import { useOperatorSession } from '@/lib/operator/session';

const CODE = /^\d{6}$/;
const CURRENCY = /^[A-Z]{3}$/;
const COUNTRY = /^[A-Z]{2}$/;
const slotKey = (s: { plan: string; interval: string }) => `${s.plan}.${s.interval}`;

/**
 * Operator console -> Prices (0.8.0, plan decision 37, ED-88): the price list per plan (Starter, Pro), billing period
 * and currency, before tax; Add currency and Edit with the authenticator code again; an increase reaches existing
 * subscriptions after a 30-day notice (mailed when saved; the table shows what they pay until then); the currency of
 * each paying country (the defaults and the operator's exceptions); plain warnings that never block a save, and
 * 0.8.6 (B.127) checks of the amounts themselves (yearly against monthly, the plan ladder, a currency out of line).
 */
export function PricesScreen() {
  const { t, formatDate, locale } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const [list, setList] = useState<PriceList | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{ currency: string | null } | null>(null);
  const [notices, setNotices] = useState<PriceNotice[]>([]);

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
    pricesApi
      .list(controller.signal)
      .then((next) => {
        setList(next);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setLoadError(true);
      });
    return () => controller.abort();
  }, [reload, sessionEnded]);

  const warnings = useMemo(() => (list ? priceWarnings(list) : []), [list]);
  const warningText = (w: PriceWarning): string => {
    switch (w.kind) {
      case 'missing':
        return t('operatorPrices.warnings.missing', {
          currency: w.currency,
          slot: t(`operatorPrices.slots.${w.plan}_${w.interval}`),
        });
      case 'exception_unpriced':
        return t('operatorPrices.warnings.exceptionUnpriced', {
          country: `${countryName(w.country, locale)} (${w.country})`,
          currency: w.currency,
          fallback: w.fallback,
        });
      case 'default_unpriced':
        return t('operatorPrices.warnings.defaultUnpriced', {
          currency: w.currency,
          fallback: w.fallback,
        });
    }
  };

  const checks = useMemo(() => (list ? priceChecks(list) : []), [list]);
  const checkText = (c: PriceCheck): string => {
    const plan = (p: string) => (p === 'pro' ? 'Pro' : 'Starter');
    switch (c.kind) {
      case 'yearly_high':
        return t('operatorPrices.checks.yearlyHigh', {
          plan: plan(c.plan),
          currency: c.currency,
          months: c.months,
        });
      case 'yearly_low':
        return t('operatorPrices.checks.yearlyLow', {
          plan: plan(c.plan),
          currency: c.currency,
          months: c.months,
        });
      case 'ladder':
        return t(
          c.interval === 'monthly'
            ? 'operatorPrices.checks.ladderMonthly'
            : 'operatorPrices.checks.ladderYearly',
          { currency: c.currency },
        );
      case 'out_of_line': {
        const slot = t(`operatorPrices.slots.${c.plan}_${c.interval}`);
        if (c.compared.length === 1)
          return t('operatorPrices.checks.higherThanOne', {
            slot,
            currency: c.currency,
            factor: c.factor,
            other: c.compared[0]!,
          });
        return t(
          c.direction === 'higher'
            ? 'operatorPrices.checks.higherThanMany'
            : 'operatorPrices.checks.lowerThanMany',
          { slot, currency: c.currency, factor: c.factor, others: c.compared.join(', ') },
        );
      }
    }
  };

  const columns = useMemo<DataTableColumn<string>[]>(
    () =>
      list
        ? [
            {
              id: 'currency',
              header: t('operatorPrices.columns.currency'),
              cell: (c) => <span className="font-tag font-medium">{c}</span>,
              width: '110px',
            },
            ...PRICE_SLOTS.map((slot) => ({
              id: slotKey(slot),
              header: t(`operatorPrices.slots.${slot.plan}_${slot.interval}`),
              align: 'end' as const,
              cell: (c: string) => {
                const p = priceIn(list, c, slot.plan, slot.interval);
                if (!p) {
                  return <span className="text-muted">{t('operatorPrices.noPrice')}</span>;
                }
                return (
                  <span className="flex flex-col items-end py-1">
                    <span className="whitespace-nowrap">
                      {formatPrice(p.amount, p.currency, locale)}
                    </span>
                    {p.existing_amount !== null && p.existing_from ? (
                      <span
                        className="text-xs whitespace-nowrap text-warning-text"
                        data-testid="price-under-notice"
                      >
                        {t('operatorPrices.underNotice', {
                          amount: formatPrice(p.existing_amount, p.currency, locale),
                          date: formatDate(p.existing_from),
                        })}
                      </span>
                    ) : null}
                  </span>
                );
              },
            })),
            {
              id: 'actions',
              header: t('operatorPrices.columns.actions'),
              srOnlyHeader: true,
              width: '64px',
              cell: (c: string) => (
                <IconButton
                  icon={Pencil}
                  label={t('operatorPrices.edit', { currency: c })}
                  onClick={() => setEditing({ currency: c })}
                />
              ),
            },
          ]
        : [],
    [list, t, formatDate, locale],
  );

  return (
    <>
      <PageTitle title={t('operatorPrices.title')} />
      <PageHeader
        title={t('operatorPrices.title')}
        description={t('operatorPrices.description', { days: list?.notice_days ?? 30 })}
        actions={
          <Button variant="primary" onClick={() => setEditing({ currency: null })} disabled={!list}>
            <Plus aria-hidden className="size-4" />
            {t('operatorPrices.addCurrency')}
          </Button>
        }
      />
      {loadError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operatorPrices.loadFailed')}
        </Banner>
      ) : (
        <div className="flex flex-col gap-6">
          {notices.length > 0 ? (
            <Banner tone="info" title={t('operatorPrices.notices.title')}>
              <ul className="flex flex-col gap-1" data-testid="price-notices">
                {notices.map((n) => (
                  <li key={`${n.currency}.${n.plan}.${n.interval}`}>
                    {t('operatorPrices.notices.line', {
                      slot: t(`operatorPrices.slots.${n.plan}_${n.interval}`),
                      from: formatPrice(n.from, n.currency, locale),
                      to: formatPrice(n.to, n.currency, locale),
                      date: formatDate(n.existing_from),
                      count: n.subscriptions,
                      mailed: n.mailed,
                    })}
                  </li>
                ))}
              </ul>
            </Banner>
          ) : null}
          {warnings.length > 0 ? (
            <Banner tone="warning">
              <ul className="flex flex-col gap-1" data-testid="price-warnings">
                {warnings.map((w) => (
                  <li key={JSON.stringify(w)} className="flex items-start gap-1.5">
                    <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>{warningText(w)}</span>
                  </li>
                ))}
              </ul>
            </Banner>
          ) : null}
          {checks.length > 0 ? (
            <Banner tone="warning" title={t('operatorPrices.checks.title')}>
              <ul className="flex flex-col gap-1" data-testid="price-checks">
                {checks.map((c) => (
                  <li key={JSON.stringify(c)} className="flex items-start gap-1.5">
                    <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>{checkText(c)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm">
                {t('operatorPrices.checks.ratesNote', { date: formatDate(REFERENCE_RATES_DATE) })}
              </p>
            </Banner>
          ) : null}
          <section aria-labelledby="price-list" className="flex flex-col gap-2">
            <h2 id="price-list" className="text-lg font-semibold text-text">
              {t('operatorPrices.listTitle')}
            </h2>
            <p className="text-base text-muted">{t('operatorPrices.listHint')}</p>
            <DataTable
              label={t('operatorPrices.listTitle')}
              columns={columns}
              rows={list?.currencies ?? []}
              getRowId={(c) => c}
              loading={!list}
              empty={
                <EmptyState
                  icon={Coins}
                  title={t('operatorPrices.emptyTitle')}
                  description={t('operatorPrices.emptyDescription')}
                />
              }
            />
          </section>
          {list ? (
            <CountryCurrencies list={list} onSaved={setList} onSessionEnded={sessionEnded} />
          ) : null}
        </div>
      )}
      {list ? (
        <PriceDialog
          list={list}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(result) => {
            const { notices: sent, ...next } = result;
            setList(next);
            setNotices(sent);
            setEditing(null);
            toast({ variant: 'success', title: t('operatorPrices.saved') });
          }}
          onSessionEnded={sessionEnded}
        />
      ) : null}
    </>
  );
}

/**
 * Add a currency, or edit the four prices of one (major units as typed, before tax; empty: no price), with the
 * authenticator code. An increase starts the 30-day notice for existing subscriptions (said in the dialog).
 */
function PriceDialog({
  list,
  editing,
  onClose,
  onSaved,
  onSessionEnded,
}: {
  list: PriceList;
  editing: { currency: string | null } | null;
  onClose: () => void;
  onSaved: (result: Awaited<ReturnType<typeof pricesApi.setCurrency>>) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, locale } = useI18n();
  const [shown, setShown] = useState(editing);
  const [currency, setCurrency] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (editing && editing !== shown) {
    setShown(editing);
    const c = editing.currency ?? '';
    setCurrency(c);
    setAmounts(
      Object.fromEntries(
        PRICE_SLOTS.map((s) => {
          const p = c ? priceIn(list, c, s.plan, s.interval) : undefined;
          return [
            slotKey(s),
            p ? moneyInputValue({ amount_minor: p.amount, currency: p.currency }, locale) : '',
          ];
        }),
      ),
    );
    setCode('');
    setErrors({});
    setFormError(null);
  }
  const adding = shown?.currency === null;
  const cur = currency.toUpperCase();

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!CURRENCY.test(cur)) found.currency = t('operatorPrices.dialog.currencyInvalid');
    else if (adding && list.currencies.includes(cur))
      found.currency = t('operatorPrices.dialog.currencyExists', { currency: cur });
    const prices: Record<string, Record<string, number | null>> = { starter: {}, pro: {} };
    for (const s of PRICE_SLOTS) {
      const typed = amounts[slotKey(s)] ?? '';
      // in the operator's regional format (0.8.2): "39,00" in de-DE
      const parsed = CURRENCY.test(cur) ? parseMoney(typed, cur, locale) : null;
      if (parsed === 'invalid' || (parsed && parsed.amount_minor <= 0)) {
        found[slotKey(s)] =
          moneyProblemText(t, typed, cur, locale) ?? t('operatorPrices.dialog.amountInvalid');
      } else {
        prices[s.plan]![s.interval] = parsed ? parsed.amount_minor : null;
      }
    }
    if (
      adding &&
      Object.keys(found).length === 0 &&
      PRICE_SLOTS.every((s) => !prices[s.plan]![s.interval])
    )
      found.form = t('operatorPrices.dialog.nothing');
    if (!CODE.test(code)) found.code = t('operatorPayments.code.invalid');
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const result = await pricesApi.setCurrency(cur, {
        prices: prices as {
          starter: { monthly: number | null; yearly: number | null };
          pro: { monthly: number | null; yearly: number | null };
        },
        code,
      });
      onSaved(result);
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.code === 'mfa-invalid-code') {
        setErrors({ code: t('operatorPayments.code.wrong') });
        setCode('');
        return;
      }
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={editing !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {adding
              ? t('operatorPrices.dialog.addTitle')
              : t('operatorPrices.dialog.editTitle', { currency: cur })}
          </DialogTitle>
          <DialogDescription>
            {t('operatorPrices.dialog.description', { days: list.notice_days })}
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void save(e)}>
          {adding ? (
            <Field
              label={t('operatorPrices.dialog.currency')}
              hint={t('operatorPrices.dialog.currencyHint')}
              required
              error={errors.currency}
            >
              {(control) => (
                <Input
                  name="currency"
                  maxLength={3}
                  className="w-28 font-tag"
                  autoFocus
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                  {...control}
                />
              )}
            </Field>
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {PRICE_SLOTS.map((s) => (
              <Field
                key={slotKey(s)}
                label={
                  CURRENCY.test(cur)
                    ? t('operatorPrices.dialog.slotIn', {
                        slot: t(`operatorPrices.slots.${s.plan}_${s.interval}`),
                        currency: cur,
                      })
                    : t(`operatorPrices.slots.${s.plan}_${s.interval}`)
                }
                hint={t('operatorPrices.dialog.amountHint', {
                  example: moneyExample(CURRENCY.test(cur) ? cur : 'USD', locale),
                })}
                error={errors[slotKey(s)]}
              >
                {(control) => (
                  <Input
                    name={`price-${s.plan}-${s.interval}`}
                    inputMode="decimal"
                    className="w-40"
                    value={amounts[slotKey(s)] ?? ''}
                    onChange={(e) => setAmounts((a) => ({ ...a, [slotKey(s)]: e.target.value }))}
                    {...control}
                  />
                )}
              </Field>
            ))}
          </div>
          <Field
            label={t('operatorPayments.code.label')}
            hint={t('operatorPrices.dialog.codeHint')}
            required
            error={errors.code}
          >
            {(control) => (
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="w-40 font-tag tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                {...control}
              />
            )}
          </Field>
          {errors.form ? (
            <p role="alert" className="text-sm text-danger-text">
              {errors.form}
            </p>
          ) : null}
          {formError ? (
            <p role="alert" className="text-sm text-danger-text">
              {t('operatorPrices.saveFailed')} {uiErrorText(t, formError)}
            </p>
          ) : null}
          <DialogFooter>
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={busy}>
              {t('operatorPrices.dialog.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DraftRule {
  key: number;
  country: string;
  currency: string;
}
let ruleKeys = 0;

/**
 * The currency of each paying country (ED-88): the defaults, and the operator's exceptions (a country and the
 * currency it pays in instead). Add, remove, Save (the whole list is replaced; no code is asked: no amount changes).
 */
function CountryCurrencies({
  list,
  onSaved,
  onSessionEnded,
}: {
  list: PriceList;
  onSaved: (list: PriceList) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const fromList = (l: PriceList): DraftRule[] =>
    l.country_currencies.map((r) => ({
      key: ++ruleKeys,
      country: r.country,
      currency: r.currency,
    }));
  const [source, setSource] = useState(list);
  const [draft, setDraft] = useState(() => fromList(list));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (list !== source) {
    setSource(list);
    setDraft(fromList(list));
    setErrors({});
  }
  const currencies = [
    ...new Set([...list.currencies, ...list.default_currencies.map((d) => d.currency)]),
  ];
  const latest = list.country_currencies
    .slice()
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];

  const save = async () => {
    const found: Record<string, string> = {};
    const seen = new Set<string>();
    draft.forEach((r, i) => {
      if (!COUNTRY.test(r.country))
        found[`${i}.country`] = t('operatorPrices.countries.countryInvalid');
      else if (seen.has(r.country)) found[`${i}.country`] = t('operatorPrices.countries.duplicate');
      seen.add(r.country);
    });
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const next = await pricesApi.setCountryCurrencies(
        draft.map((r) => ({ country: r.country, currency: r.currency })),
      );
      onSaved(next);
      toast({ variant: 'success', title: t('operatorPrices.countries.saved') });
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="price-countries"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="price-countries"
    >
      <div className="flex flex-col gap-1">
        <h2 id="price-countries" className="text-lg font-semibold text-text">
          {t('operatorPrices.countries.title')}
        </h2>
        <p className="text-base text-muted">
          {t('operatorPrices.countries.description', { fallback: list.fallback_currency })}
        </p>
        <ul className="flex flex-col gap-0.5 text-sm text-muted" data-testid="price-defaults">
          {list.default_currencies.map((d) => (
            <li key={d.currency}>
              {d.countries === null
                ? t('operatorPrices.countries.defaultOther', { currency: d.currency })
                : t('operatorPrices.countries.defaultFor', {
                    currency: d.currency,
                    countries:
                      d.countries.length > 3
                        ? t('operatorPrices.countries.euroCountries', { count: d.countries.length })
                        : d.countries.join(', '),
                  })}
            </li>
          ))}
        </ul>
        {latest ? (
          <p className="text-sm text-muted">
            {t('operatorPrices.countries.updated', {
              date: formatDateTime(latest.updated_at),
              who: latest.updated_by,
            })}
          </p>
        ) : null}
      </div>
      {draft.length === 0 ? (
        <p className="text-base text-muted" data-testid="price-countries-empty">
          {t('operatorPrices.countries.none')}
        </p>
      ) : (
        <ul aria-label={t('operatorPrices.countries.listLabel')} className="flex flex-col gap-2">
          {draft.map((r, i) => (
            <li
              key={r.key}
              className="flex flex-wrap items-start gap-2"
              data-testid="price-country-rule"
            >
              <div className="flex w-64 flex-col gap-1">
                <CountrySelect
                  aria-label={t('operatorPrices.countries.country', { position: i + 1 })}
                  withCode
                  className="w-full"
                  placeholder={t('operatorPrices.countries.countryPlaceholder')}
                  value={r.country}
                  invalid={!!errors[`${i}.country`]}
                  onChange={(country) =>
                    setDraft((rules) => rules.map((x, j) => (j === i ? { ...x, country } : x)))
                  }
                />
                {errors[`${i}.country`] ? (
                  <span className="text-sm text-danger-text">{errors[`${i}.country`]}</span>
                ) : null}
              </div>
              <span className="pt-2 text-sm text-muted">
                {t('operatorPrices.countries.paysIn')}
              </span>
              <div className="w-32">
                <Select
                  aria-label={t('operatorPrices.countries.currency', { position: i + 1 })}
                  value={r.currency}
                  onValueChange={(v) =>
                    setDraft((rules) => rules.map((x, j) => (j === i ? { ...x, currency: v } : x)))
                  }
                  options={currencies.map((c) => ({ value: c, label: c }))}
                />
              </div>
              <IconButton
                icon={Trash2}
                label={t('operatorPrices.countries.remove', { position: i + 1 })}
                onClick={() => setDraft((rules) => rules.filter((_, j) => j !== i))}
              />
            </li>
          ))}
        </ul>
      )}
      {formError ? (
        <p role="alert" className="text-sm text-danger-text">
          {t('operatorPrices.countries.saveFailed')} {uiErrorText(t, formError)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() =>
            setDraft((rules) => [
              ...rules,
              { key: ++ruleKeys, country: '', currency: currencies[0] ?? 'INR' },
            ])
          }
        >
          <Plus aria-hidden className="size-4" />
          {t('operatorPrices.countries.add')}
        </Button>
        <div className="flex-1" />
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          {t('operatorPrices.countries.save')}
        </Button>
      </div>
    </section>
  );
}
