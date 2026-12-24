'use client';

import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import type { CustodySettings } from '@/lib/loaners/api';
import type { Category } from '@/lib/registry/types';

type Setting = CustodySettings['receiver_confirmation'];

const MODES = ['off', 'categories', 'always'] as const;

/**
 * "Ask the receiver to confirm" (V1.1-6): nobody, the assets of some categories, or every asset.
 * Part of the custody defaults form, which saves it.
 */
export function ReceiverConfirmation({
  value,
  onChange,
  categories,
  loading,
  readOnly,
  error,
}: {
  value: Setting;
  onChange: (value: Setting) => void;
  categories: readonly Category[];
  loading: boolean;
  readOnly: boolean;
  error?: string;
}) {
  const { t } = useI18n();
  const name = useId();
  const errorId = `${name}-error`;
  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={error ? `${errorId} ${name}-hint` : `${name}-hint`}
    >
      <legend className="text-base font-medium text-text">
        {t('organisation.custody.receiver.label')}
      </legend>
      <p id={`${name}-hint`} className="text-sm text-muted">
        {t('organisation.custody.receiver.hint')}
      </p>
      {MODES.map((mode) => (
        <label key={mode} className="flex min-h-6 items-center gap-2 text-base">
          <input
            type="radio"
            name={name}
            value={mode}
            checked={value.mode === mode}
            disabled={readOnly}
            onChange={() => onChange({ ...value, mode })}
            className="size-4 accent-primary"
          />
          {t(`organisation.custody.receiver.modes.${mode}`)}
        </label>
      ))}
      {value.mode === 'categories' ? (
        loading ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <div
            role="group"
            aria-label={t('organisation.custody.receiver.categories')}
            className="flex max-h-60 flex-col gap-1 overflow-auto rounded-md border border-border p-3"
          >
            {categories
              .filter((c) => !c.archived_at)
              .map((category) => (
                <Checkbox
                  key={category.id}
                  label={category.name}
                  disabled={readOnly}
                  checked={value.category_ids.includes(category.id)}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...value,
                      category_ids:
                        checked === true
                          ? [...value.category_ids, category.id]
                          : value.category_ids.filter((id) => id !== category.id),
                    })
                  }
                />
              ))}
          </div>
        )
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
