'use client';

import Link from 'next/link';
import { useState } from 'react';
import { appLinks } from '@site/config';
import type { Interval, PlanKey } from '@/lib/plans';
import { buttonClass, Check } from './ui';

/** A plan as the table shows it, its texts already in the page's language (built by `pricingTableProps`). */
export interface PricingPlanView {
  key: PlanKey;
  name: string;
  summary: string;
  /** The formatted price per period; null = free (Free) or by agreement (Enterprise). */
  price: Record<Interval, string> | null;
  /** The formatted price of the Free plan (₹0). */
  zero: string;
  byAgreement: boolean;
  /** The button of a paid plan ("Choose Starter"). */
  choose: string;
  lines: string[];
}

export interface PricingTableLabels {
  period: string;
  monthly: string;
  yearly: string;
  yearlyNote: string;
  switchNote: string;
  perMonth: string;
  perYear: string;
  forever: string;
  contactUs: string;
  startFree: string;
}

/** The four plans with the Monthly / Yearly switch (prices before GST). */
export function PricingTable({
  plans,
  labels,
  contactHref,
}: {
  plans: PricingPlanView[];
  labels: PricingTableLabels;
  /** The contact page in the page's language. */
  contactHref: string;
}) {
  const [interval, setPeriod] = useState<Interval>('monthly');
  return (
    <div>
      <div className="flex justify-center">
        <div
          role="group"
          aria-label={labels.period}
          className="inline-flex rounded-full border border-border bg-surface p-1"
        >
          {(['monthly', 'yearly'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={interval === value}
              onClick={() => setPeriod(value)}
              className="rounded-full px-4 py-1.5 text-base font-medium text-muted aria-pressed:bg-primary aria-pressed:text-primary-on"
            >
              {value === 'monthly' ? labels.monthly : labels.yearly}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-center text-sm text-muted">
        {interval === 'yearly' ? labels.yearlyNote : labels.switchNote}
      </p>

      <ul className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => {
          const featured = plan.key === 'starter';
          return (
            <li
              key={plan.key}
              data-testid={`plan-${plan.key}`}
              className={`flex flex-col rounded-xl border bg-surface p-6 ${
                featured ? 'border-primary shadow-md' : 'border-border'
              }`}
            >
              <h3 className="text-xl font-semibold">{plan.name}</h3>
              <p className="mt-1 min-h-12 text-base text-muted">{plan.summary}</p>
              <p className="mt-4" data-testid={`price-${plan.key}`}>
                {plan.byAgreement ? (
                  <span className="text-3xl font-semibold">{labels.contactUs}</span>
                ) : plan.price ? (
                  <>
                    <span className="text-3xl font-semibold">{plan.price[interval]}</span>
                    <span className="whitespace-nowrap text-base text-muted">
                      {' '}
                      {interval === 'monthly' ? labels.perMonth : labels.perYear}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-3xl font-semibold">{plan.zero}</span>
                    <span className="text-base text-muted"> {labels.forever}</span>
                  </>
                )}
              </p>
              {plan.byAgreement ? (
                <Link href={contactHref} className={`${buttonClass('secondary')} mt-6`}>
                  {labels.contactUs}
                </Link>
              ) : (
                <a
                  href={appLinks.signup}
                  className={`${buttonClass(featured ? 'primary' : 'secondary')} mt-6`}
                >
                  {plan.price ? plan.choose : labels.startFree}
                </a>
              )}
              <ul className="mt-6 flex flex-col gap-2.5 text-base">
                {plan.lines.map((line) => (
                  <li key={line} className="flex gap-2">
                    <Check />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
