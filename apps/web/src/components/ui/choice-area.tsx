'use client';

import { ChevronRight } from 'lucide-react';
import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/cn';

/** One choice in a {@link ChoiceArea}: a plain label, and the raw code behind it (tooltip, or printed). */
export interface ChoiceOption {
  value: string;
  label: string;
  /** The technical name (`asset:checkout`, `asset.created`): the label's tooltip; under it when `showCodes`. */
  code?: string;
}

/** A per-browser on/off choice read from `localStorage` (storage may be blocked: then off). */
export function readStoredFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** Remember a per-browser on/off choice; when storage is unavailable it lasts for this visit only. */
export function writeStoredFlag(key: string, on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // storage unavailable: the choice lasts for this visit
  }
}

/**
 * One area of a "choose several" picker (API key permissions, webhook events): a tri-state checkbox for
 * the whole area ("All of Locations"), the area name, a muted "2 of 6" / "None" summary and a chevron.
 * The name button opens and closes the list of the area's options (a disclosure: `aria-expanded`,
 * `aria-controls`); the checkbox sits beside it, not inside it. An option's code is its tooltip, and
 * shows under the label when `showCodes`. Render rows inside a `<ul>`; the row is an `<li>`.
 */
export function ChoiceArea({
  name,
  options,
  chosen,
  expanded,
  showCodes,
  selectAllLabel,
  noneLabel,
  countLabel,
  onExpandedChange,
  onToggle,
  'data-testid': testId,
}: {
  name: string;
  options: readonly ChoiceOption[];
  chosen: ReadonlySet<string>;
  expanded: boolean;
  showCodes: boolean;
  /** The accessible name of the area's checkbox ("All of Locations"). */
  selectAllLabel: string;
  /** The summary when nothing in the area is chosen ("None"). */
  noneLabel: string;
  /** The summary when some are chosen ("2 of 6"). */
  countLabel: (chosen: number, total: number) => string;
  onExpandedChange: (expanded: boolean) => void;
  onToggle: (values: readonly string[], on: boolean) => void;
  'data-testid'?: string;
}) {
  const panelId = useId();
  const values = options.map((o) => o.value);
  const count = values.filter((v) => chosen.has(v)).length;
  const state = count === 0 ? false : count === values.length ? true : 'indeterminate';
  return (
    <li data-testid={testId} className="min-w-0">
      <div className="flex min-h-9 items-center gap-1 pe-2 ps-3">
        <Checkbox
          checked={state}
          onCheckedChange={(v) => onToggle(values, v === true)}
          aria-label={selectAllLabel}
        />
        <h3 className="min-w-0 flex-1 text-base font-medium text-text">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => onExpandedChange(!expanded)}
            className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-sm py-1 ps-1 text-start"
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
            <span className={cn('shrink-0 text-sm', count === 0 ? 'text-muted' : 'text-text')}>
              {count === 0 ? noneLabel : countLabel(count, values.length)}
            </span>
            <ChevronRight
              aria-hidden
              className={cn(
                'size-4 shrink-0 text-muted motion-safe:transition-transform',
                expanded && 'rotate-90 rtl:-rotate-90',
              )}
            />
          </button>
        </h3>
      </div>
      <ul id={panelId} hidden={!expanded} className="flex flex-col gap-1.5 pt-0.5 pe-3 pb-3 ps-11">
        {options.map((o) => (
          <li key={o.value}>
            <Checkbox
              checked={chosen.has(o.value)}
              onCheckedChange={(v) => onToggle([o.value], v === true)}
              labelClassName="items-start"
              className="mt-1"
              label={
                <span title={o.code} className="flex min-w-0 flex-col">
                  <span>{o.label}</span>
                  {showCodes && o.code ? (
                    <span className="font-tag text-xs break-all text-muted">{o.code}</span>
                  ) : null}
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </li>
  );
}
