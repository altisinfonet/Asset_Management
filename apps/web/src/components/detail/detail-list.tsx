'use client';

import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/** One label and value row of a detail card. An empty value (`''`, `null`, `undefined`) is not listed. */
export type DetailRow = { label: string; value: ReactNode; testId?: string; key?: string };

/** Whether a row has something to show. */
export const hasValue = (row: DetailRow): boolean =>
  row.value !== '' && row.value !== null && row.value !== undefined && row.value !== false;

/**
 * Label and value rows of a detail page (layout of 2026-12-23): a row without a value is left out,
 * so a card never shows rows of "-". When every row is empty it shows one muted line instead
 * (`empty`), with an optional link (`emptyLink`, like "Add them" to the edit page); without `empty`
 * it shows nothing. `loading` holds the verdict while the names behind the values still load.
 */
export function DetailList({
  rows,
  empty,
  emptyLink,
  emptyTestId,
  loading = false,
}: {
  rows: DetailRow[];
  empty?: string;
  emptyLink?: { href: string; label: string } | undefined;
  emptyTestId?: string;
  loading?: boolean;
}) {
  if (loading) return <Skeleton className="h-16 w-full" />;
  const shown = rows.filter(hasValue);
  if (shown.length > 0) {
    return (
      <dl className="grid grid-cols-[minmax(7rem,11rem)_1fr] gap-x-3 gap-y-2 text-base">
        {shown.map((row) => (
          <Fragment key={row.key ?? row.label}>
            <dt className="text-muted">{row.label}</dt>
            <dd className="min-w-0 break-words" data-testid={row.testId}>
              {row.value}
            </dd>
          </Fragment>
        ))}
      </dl>
    );
  }
  if (!empty) return null;
  return (
    <p className="text-base text-muted" data-testid={emptyTestId}>
      {empty}
      {emptyLink ? (
        <>
          {' '}
          <Link
            href={emptyLink.href}
            className="rounded-sm text-primary-text underline underline-offset-2"
          >
            {emptyLink.label}
          </Link>
        </>
      ) : null}
    </p>
  );
}
