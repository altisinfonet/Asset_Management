'use client';

import { Check } from 'lucide-react';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { RUN_STEPS, runStepIndex, type RunStep } from '@/lib/snipeit/helpers';

/**
 * The step indicator of a Snipe-IT import (design system W21, like the import wizard's): numbered
 * steps, the current one with `aria-current="step"`, finished ones with a check. Steps of a run cannot
 * be revisited (its state decides where it is), so none of them is a link.
 */
export function RunStepper({ step }: { step: RunStep }) {
  const { t } = useI18n();
  const current = runStepIndex(step);
  const finished = step === 'done';
  return (
    <div className="mb-6 flex flex-col gap-1">
      <p className="text-sm text-muted" data-testid="snipeit-step-caption">
        {t('snipeit.steps.current', {
          current: current + 1,
          total: RUN_STEPS.length,
          name: t(`snipeit.steps.${RUN_STEPS[current]!}`),
        })}
      </p>
      <ol aria-label={t('snipeit.steps.label')} className="flex flex-wrap gap-x-1 gap-y-2">
        {RUN_STEPS.map((name, index) => {
          const done = index < current || (finished && index === current);
          const active = index === current && !finished;
          return (
            <li key={name} aria-current={active ? 'step' : undefined} className="flex items-center">
              <span className="flex min-h-(--size-control-dense) items-center gap-2 px-2">
                <span
                  aria-hidden
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                    done && 'border-success bg-success-subtle text-success-text',
                    active && 'border-primary bg-primary text-primary-on',
                    !done && !active && 'border-border-strong text-muted',
                  )}
                >
                  {done ? <Check className="size-3.5" /> : index + 1}
                </span>
                <span className={cn('text-sm', active ? 'font-semibold text-text' : 'text-muted')}>
                  {t(`snipeit.steps.${name}`)}
                </span>
              </span>
              {index < RUN_STEPS.length - 1 ? (
                <span aria-hidden className="mx-1 hidden h-px w-4 bg-border-strong sm:block" />
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
