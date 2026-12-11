'use client';

import { CircleX } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  'aria-required': true | undefined;
}

export interface FieldProps {
  label: ReactNode;
  /** Render the control with the wiring props spread onto it. */
  children: (control: FieldControlProps) => ReactNode;
  hint?: ReactNode;
  /** Error text; makes the control invalid and is announced through `aria-describedby`. */
  error?: ReactNode;
  /** The control must have a value: sets `aria-required`; the label carries no marker. */
  required?: boolean;
  /**
   * Leave out the "(optional)" marker of a field that is not `required`: read-only values, search
   * and filter boxes, and choices that always have a value (a select with no empty option that is
   * a setting rather than data, for example the import options).
   */
  hideOptional?: boolean;
  className?: string;
  /** Something at the end of the label row, outside the label (for example "Forgot password?"). */
  labelAside?: ReactNode;
}

/**
 * Form layout: label above the control, hint and error below, linked with `aria-describedby`.
 * Fields a person may leave empty say "(optional)" after the label; required fields carry no text
 * marker but keep `aria-required` (design system W8, founder 2026-12-11).
 */
export function Field({
  label,
  children,
  hint,
  error,
  required,
  hideOptional,
  className,
  labelAside,
}: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const labelElement = (
    <label htmlFor={id} className="text-base font-medium text-text">
      {label}
      {required || hideOptional ? null : <OptionalMark />}
    </label>
  );

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {labelAside ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          {labelElement}
          {labelAside}
        </div>
      ) : (
        labelElement
      )}
      {children({
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required ? true : undefined,
      })}
      {hint ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
          <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The muted "(optional)" after the label of a field a person may leave empty (design system W8).
 * A real space comes first (it renders as wide as `ml-1`), so the accessible name reads
 * "Notes (optional)" and not "Notes(optional)".
 */
export function OptionalMark() {
  const t = useT();
  return (
    <>
      {' '}
      <span className="font-normal text-muted">{t('common.optional')}</span>
    </>
  );
}
