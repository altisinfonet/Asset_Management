'use client';

import Link from 'next/link';
import { useState } from 'react';
import { appLinks } from '@site/config';
import { formatInr, planLines, SITE_PLANS, type Interval } from '@/lib/plans';
import { buttonClass, Check } from './ui';

/** The four plans with the Monthly / Yearly switch (prices before GST). */
export function PricingTable() {
  const [interval, setPeriod] = useState<Interval>('monthly');
  return (
    <div>
      <div className="flex justify-center">
        <div
          role="group"
          aria-label="Billing period"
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
              {value === 'monthly' ? 'Monthly' : 'Yearly'}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-center text-sm text-muted">
        {interval === 'yearly'
          ? 'Yearly: about two months free.'
          : 'Switch to yearly for about two months free.'}
      </p>

      <ul className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {SITE_PLANS.map((plan) => {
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
                  <span className="text-3xl font-semibold">Contact us</span>
                ) : plan.price ? (
                  <>
                    <span className="text-3xl font-semibold">
                      {formatInr(plan.price[interval])}
                    </span>
                    <span className="whitespace-nowrap text-base text-muted">
                      {interval === 'monthly' ? ' a month' : ' a year'} + GST
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-3xl font-semibold">{formatInr(0)}</span>
                    <span className="text-base text-muted"> forever</span>
                  </>
                )}
              </p>
              {plan.byAgreement ? (
                <Link href="/contact/" className={`${buttonClass('secondary')} mt-6`}>
                  Contact us
                </Link>
              ) : (
                <a
                  href={appLinks.signup}
                  className={`${buttonClass(featured ? 'primary' : 'secondary')} mt-6`}
                >
                  {plan.price ? `Choose ${plan.name}` : 'Start free'}
                </a>
              )}
              <ul className="mt-6 flex flex-col gap-2.5 text-base">
                {planLines(plan).map((line) => (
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
