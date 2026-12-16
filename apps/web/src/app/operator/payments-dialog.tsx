'use client';

import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { countryName } from '@/lib/country';
import { uiErrorText } from '@/lib/error-text';
import { formatPrice, moneyExample, moneyProblemText, parseMoney } from '@/lib/money';
import {
  operatorApi,
  toOperatorError,
  type OperatorOrganisation,
  type OperatorPayment,
  type OperatorRefund,
} from '@/lib/operator/api';

const CODE = /^\d{6}$/;
/** An amount typed in rupees ("1750", "1,750.50") as paise; undefined when it is not one. */
/**
 * 0.8.3 (ED-88 amendment): the evidence of the customer's location of a payment: the billing details' country, the
 * client address's country, the card's country, and what was decided (marked when the pieces disagree).
 */
function PaymentLocation({ location }: { location: NonNullable<OperatorPayment['location']> }) {
  const { t, locale } = useI18n();
  const unknown = t('operatorRefunds.locationUnknown');
  const country = (code: string | null) => (code ? countryName(code, locale) : unknown);
  const card = location.card_country
    ? countryName(location.card_country, locale)
    : location.card_international
      ? t('operatorRefunds.cardAbroad')
      : unknown;
  return (
    <span
      className="text-sm text-muted"
      data-testid="operator-payment-location"
      data-mismatch={location.mismatch ? 'true' : 'false'}
    >
      {t('operatorRefunds.location', {
        billing: country(location.billing_country),
        ip: country(location.ip_country),
        card,
        decided: t(`operatorRefunds.decided.${location.decided}`),
        basis: location.basis,
      })}
      {location.mismatch ? (
        <span className="ms-1 font-medium text-danger-text">
          {t('operatorRefunds.locationMismatch')}
        </span>
      ) : null}
    </span>
  );
}

export function amountInMinor(value: string, currency: string, locale: string): number | undefined {
  // in the operator's regional format (0.8.2): "1.750,50" in de-DE, "1,750.50" in en-IN
  const money = parseMoney(value, currency, locale);
  return money && money !== 'invalid' && money.amount_minor >= 1 ? money.amount_minor : undefined;
}

/** A key per refund the dialog opens: a retry of the same request never refunds twice (the API's idempotency). */
function newKey(): string {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `rf-${id}`;
}

const STATUS_TONE: Record<OperatorRefund['status'], 'neutral' | 'info' | 'success' | 'danger'> = {
  requested: 'neutral',
  pending: 'info',
  processed: 'success',
  failed: 'danger',
};

/**
 * Payments... of the operator console's organisation row (0.7.2, ED-85 phase 2): the organisation's paid payments
 * (newest 20, from its plan settings) with what was refunded, and Refund... on each one with something left: full or
 * partial, a reason (kept in the operator audit log) and the authenticator code again. The API refunds through the
 * provider that took the payment and issues the GST credit note; the subscription is not changed.
 */
export function PaymentsDialog({
  organisation,
  onClose,
  onSessionEnded,
  onRefunded,
}: {
  organisation: OperatorOrganisation | null;
  onClose: () => void;
  onSessionEnded: (ui: UiError) => boolean;
  onRefunded: (refund: OperatorRefund) => void;
}) {
  const { t } = useI18n();
  const [payments, setPayments] = useState<OperatorPayment[] | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [refunding, setRefunding] = useState<OperatorPayment | null>(null);
  const [shown, setShown] = useState(organisation);
  if (organisation && organisation !== shown) {
    setShown(organisation);
    setPayments(null);
    setLoadError(null);
    setRefunding(null);
  }
  const id = organisation?.id;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    operatorApi
      .plan(id, controller.signal)
      .then((d) => setPayments(d.payments))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const ui = toOperatorError(err);
        if (!onSessionEnded(ui)) setLoadError(ui);
      });
    return () => controller.abort();
  }, [id, onSessionEnded]);

  const name = shown?.name ?? '';
  return (
    <Dialog open={organisation !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {refunding
              ? t('operatorRefunds.refundTitle', { name })
              : t('operatorRefunds.title', { name })}
          </DialogTitle>
          <DialogDescription>
            {refunding ? t('operatorRefunds.refundDescription') : t('operatorRefunds.description')}
          </DialogDescription>
        </DialogHeader>
        {loadError ? (
          <FormError message={t('operatorRefunds.loadFailed')} requestId={loadError.requestId} />
        ) : !payments ? (
          <div role="status" className="flex flex-col gap-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : refunding && id ? (
          <RefundForm
            organisationId={id}
            payment={refunding}
            onBack={() => setRefunding(null)}
            onSessionEnded={onSessionEnded}
            onDone={(refund, payment) => {
              setPayments((list) => (list ?? []).map((p) => (p.id === payment.id ? payment : p)));
              setRefunding(null);
              onRefunded(refund);
            }}
          />
        ) : (
          <PaymentList payments={payments} onRefund={setRefunding} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaymentList({
  payments,
  onRefund,
  onClose,
}: {
  payments: OperatorPayment[];
  onRefund: (payment: OperatorPayment) => void;
  onClose: () => void;
}) {
  const { t, formatDate, locale } = useI18n();
  const price = (amount: number, currency: string) => formatPrice(amount, currency, locale);
  return (
    <div className="flex flex-col gap-4">
      {payments.length === 0 ? (
        <p className="text-base text-muted" data-testid="operator-payments-empty">
          {t('operatorRefunds.none')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="operator-payments">
          {payments.map((p) => (
            <li
              key={p.id}
              className="flex flex-col gap-2 rounded-md border border-border p-3"
              data-testid="operator-payment"
            >
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-base font-medium text-text">
                    {t('operatorRefunds.paymentLine', {
                      amount: price(p.amount, p.currency),
                      plan: t(`operatorPlan.plans.${p.plan}`),
                      interval: t(`operatorPlan.subscription.interval.${p.interval}`),
                    })}
                    {p.status === 'refused' ? (
                      <Badge tone="danger" className="ms-2" data-testid="operator-payment-refused">
                        {t('operatorRefunds.refused')}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="text-sm text-muted">
                    {[
                      p.paid_at ? formatDate(p.paid_at) : null,
                      t(`operatorRefunds.kinds.${p.kind}`),
                      p.provider_label,
                      p.invoice_number,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {p.location ? <PaymentLocation location={p.location} /> : null}
                  {p.refunded_amount > 0 ? (
                    <span className="text-sm text-muted" data-testid="operator-payment-refunded">
                      {t('operatorRefunds.refundedSoFar', {
                        refunded: price(p.refunded_amount, p.currency),
                        left: price(p.refundable_amount, p.currency),
                      })}
                    </span>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  disabled={p.refundable_amount <= 0}
                  aria-label={t('operatorRefunds.refundNamed', {
                    amount: price(p.amount, p.currency),
                  })}
                  onClick={() => onRefund(p)}
                >
                  {p.refundable_amount > 0
                    ? t('operatorRefunds.refundItem')
                    : t('operatorRefunds.refundedInFull')}
                </Button>
              </div>
              {p.refunds.length > 0 ? (
                <ul className="flex flex-col gap-1 border-t border-border pt-2">
                  {p.refunds.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center gap-2 text-sm"
                      data-testid="operator-refund"
                    >
                      <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
                        {t(`operatorRefunds.statuses.${r.status}`)}
                      </Badge>
                      <span className="text-text">{price(r.amount, r.currency)}</span>
                      <span className="min-w-0 break-words text-muted">
                        {[formatDate(r.created_at), r.credit_note_number, r.reason, r.requested_by]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {r.failure_reason ? (
                        <span className="basis-full text-sm text-danger-text">
                          {r.failure_reason}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">{t('operatorRefunds.planHint')}</p>
      <DialogFooter>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </DialogFooter>
    </div>
  );
}

type FieldKey = 'amount' | 'reason' | 'code';

function RefundForm({
  organisationId,
  payment,
  onBack,
  onDone,
  onSessionEnded,
}: {
  organisationId: string;
  payment: OperatorPayment;
  onBack: () => void;
  onDone: (refund: OperatorRefund, payment: OperatorPayment) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, locale } = useI18n();
  const name = useId();
  const [key] = useState(newKey);
  const [full, setFull] = useState(true);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const left = payment.refundable_amount;
  const price = (minor: number) => formatPrice(minor, payment.currency, locale);
  const partial = full ? undefined : amountInMinor(amount, payment.currency, locale);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Partial<Record<FieldKey, string>> = {};
    if (!full && (partial === undefined || partial > left)) {
      found.amount =
        moneyProblemText(t, amount, payment.currency, locale) ??
        t('operatorRefunds.amountInvalid', { left: price(left) });
    }
    if (reason.trim().length < 3) found.reason = t('operatorRefunds.reasonRequired');
    if (!CODE.test(code)) found.code = t('operatorPayments.code.invalid');
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const out = await operatorApi.refundPayment(organisationId, payment.id, {
        ...(full ? {} : { amount: partial }),
        reason: reason.trim(),
        code,
        idempotency_key: key,
      });
      onDone(out.refund, out.payment);
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.code === 'mfa-invalid-code') {
        setErrors({ code: t('operatorPayments.code.wrong') });
        setCode('');
        return;
      }
      const byField: Partial<Record<FieldKey, string>> = {};
      for (const fe of ui.fieldErrors) {
        const k = fe.pointer.replace(/^\//, '') as FieldKey;
        if (k === 'amount' || k === 'reason' || k === 'code') byField[k] ??= fe.message;
      }
      setErrors(byField);
      if (Object.keys(byField).length === 0) setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      noValidate
      className="flex flex-col gap-4"
      data-testid="refund-form"
    >
      <div className="rounded-md border border-border bg-sunken p-3 text-sm">
        <span className="block font-medium text-text">
          {t('operatorRefunds.paymentLine', {
            amount: price(payment.amount),
            plan: t(`operatorPlan.plans.${payment.plan}`),
            interval: t(`operatorPlan.subscription.interval.${payment.interval}`),
          })}
        </span>
        <span className="block text-muted">
          {t('operatorRefunds.through', { provider: payment.provider_label })}
          {payment.invoice_number ? ` · ${payment.invoice_number}` : ''}
        </span>
        <span className="block text-muted">{t('operatorRefunds.left', { left: price(left) })}</span>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium text-text">
          {t('operatorRefunds.howMuch')}
        </legend>
        <label className="flex items-center gap-2 text-base text-text">
          <input
            type="radio"
            name={name}
            checked={full}
            onChange={() => setFull(true)}
            className="size-4 accent-primary"
          />
          {t('operatorRefunds.full', { amount: price(left) })}
        </label>
        <label className="flex items-center gap-2 text-base text-text">
          <input
            type="radio"
            name={name}
            checked={!full}
            onChange={() => setFull(false)}
            className="size-4 accent-primary"
          />
          {t('operatorRefunds.partial')}
        </label>
        {!full ? (
          <Field
            label={t('operatorRefunds.amount', { currency: payment.currency })}
            hint={t('operatorRefunds.amountHint', { left: price(left) })}
            required
            error={errors.amount}
          >
            {(control) => (
              <Input
                name="amount"
                inputMode="decimal"
                placeholder={moneyExample(payment.currency, locale)}
                className="w-48"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                {...control}
              />
            )}
          </Field>
        ) : null}
      </fieldset>
      <Field
        label={t('operatorRefunds.reason')}
        hint={t('operatorRefunds.reasonHint')}
        required
        error={errors.reason}
      >
        {(control) => (
          <Textarea
            name="reason"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            {...control}
          />
        )}
      </Field>
      <Field
        label={t('operatorPayments.code.label')}
        hint={t('operatorRefunds.codeHint')}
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
      <Banner tone="info">{t('operatorRefunds.notice')}</Banner>
      <FormError
        message={formError ? uiErrorText(t, formError) : null}
        requestId={formError?.requestId}
      />
      <DialogFooter>
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          <ArrowLeft aria-hidden className="size-4" />
          {t('operatorRefunds.back')}
        </Button>
        <Button type="submit" variant="danger" loading={busy}>
          {full
            ? t('operatorRefunds.submitAmount', { amount: price(left) })
            : partial !== undefined && partial <= left
              ? t('operatorRefunds.submitAmount', { amount: price(partial) })
              : t('operatorRefunds.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
