'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { DepartmentPicker } from '@/components/registry/department-picker';
import { LocationPicker } from '@/components/registry/location-picker';
import { PersonPicker } from '@/components/registry/person-picker';
import { AssetPicker } from '@/components/registry/asset-picker';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { usePools } from '@/lib/loaners/queries';
import { assetsApi, peopleApi } from '@/lib/registry/api';
import { useLookups } from '@/lib/registry/queries';
import type { ReportFilter } from '@/lib/reports/api';
import { isListFilter, listValues } from '@/lib/reports/view';
import { stocktakesApi } from '@/lib/stocktakes/api';
import { useDebounced } from '@/lib/use-debounced';

const ANY = '__any__';

export interface Choice {
  value: string;
  label: string;
}

/** The label of an enum option: a known one from the catalogue, else the value made readable. */
export function useOptionLabel() {
  const { t } = useI18n();
  return (value: string) => {
    const key = `reports.options.${value}` as 'reports.options.open';
    // a missing message comes back as its key
    const text = t(key);
    if (text !== key) return text;
    const plain = value.replace(/_/g, ' ');
    return plain.charAt(0).toUpperCase() + plain.slice(1);
  };
}

/**
 * Several values of a list filter (`uuid_list`, `enum_list`): a menu button with a checkbox per
 * option, the button saying how many are chosen. Keyboard: the menu pattern (arrows, Space, Esc).
 */
function MultiSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Choice[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useI18n();
  const chosen = new Set(value);
  const summary =
    value.length === 0
      ? t('reports.filters.any')
      : value.length === 1
        ? (options.find((o) => o.value === value[0])?.label ??
          t('reports.filters.selected', { count: 1 }))
        : t('reports.filters.selected', { count: value.length });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`${label}: ${summary}`}
          className="w-full justify-between font-normal"
          data-testid="report-multi"
        >
          <span className="truncate">{summary}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={chosen.has(option.value)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) => {
              const next = new Set(chosen);
              if (on) next.add(option.value);
              else next.delete(option.value);
              // keep the options' order, so the address does not depend on the click order
              onChange(options.filter((o) => next.has(o.value)).map((o) => o.value));
            }}
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A text or number field that commits its value a moment after typing stops. */
function DebouncedInput({
  value,
  onCommit,
  ...props
}: {
  value: string;
  onCommit: (value: string) => void;
  'aria-label': string;
  type?: string;
  inputMode?: 'numeric';
  placeholder?: string;
  invalid?: boolean;
  min?: number;
  max?: number;
}) {
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  // the value changed from outside (Clear filters, another report): show it
  if (value !== synced) {
    setSynced(value);
    setText(value);
  }
  const debounced = useDebounced(text, 400);
  useEffect(() => {
    if (debounced !== value) onCommit(debounced);
    // only a settled text commits; `value` and `onCommit` follow it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  return <Input {...props} value={text} onChange={(e) => setText(e.target.value)} />;
}

/** Person filter: the picker remembers a name; from an address only the id is known, so it is read. */
function PersonFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [picked, setPicked] = useState<{ id: string; display_name: string } | null>(null);
  const known = picked?.id === value ? picked : null;
  const person = useQuery({
    queryKey: ['person', value],
    queryFn: () => peopleApi.get(value),
    enabled: !!value && !known,
    retry: false,
  });
  const ref = value
    ? (known ?? { id: value, display_name: person.data?.value.display_name ?? '' })
    : null;
  return (
    <PersonPicker
      aria-label={label}
      value={ref}
      clearable
      includeInactive
      onChange={(next) => {
        setPicked(next);
        onChange(next?.id ?? '');
      }}
    />
  );
}

/** Asset filter: like the person filter, the tag and name of an id from the address are read. */
function AssetFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const known = picked?.id === value ? picked : null;
  const asset = useQuery({
    queryKey: ['asset', value],
    queryFn: () => assetsApi.get(value),
    enabled: !!value && !known,
    retry: false,
  });
  const a = asset.data?.value;
  const ref = value
    ? (known ?? {
        id: value,
        label: a ? (a.name ? `${a.asset_tag} - ${a.name}` : a.asset_tag) : '',
      })
    : null;
  return (
    <AssetPicker
      aria-label={label}
      value={ref}
      onChange={(next) => {
        setPicked(next);
        onChange(next?.id ?? '');
      }}
    />
  );
}

/** The choices of a uuid filter whose kind has no picker of its own, from the shared lookups. */
function useRefChoices(filters: readonly ReportFilter[]) {
  const lookups = useLookups();
  const refs = new Set(filters.map((f) => f.ref));
  const pools = usePools(refs.has('loaner_pool'));
  const stocktakes = useQuery({
    queryKey: ['stocktakes', 'report-filter'],
    queryFn: () => stocktakesApi.list({ limit: 100 }),
    enabled: refs.has('stocktake'),
    select: (page) => page.data,
  });
  return useMemo(() => {
    const live = <T extends { id: string; name: string; archived_at?: string | null }>(
      list: readonly T[],
    ): Choice[] =>
      list
        .filter((item) => !item.archived_at)
        .map((item) => ({ value: item.id, label: item.name }));
    return {
      category: live(lookups.categories),
      model: live(lookups.models),
      status: live(lookups.statuses),
      vendor: live(lookups.vendors),
      manufacturer: live(lookups.manufacturers),
      department: live(lookups.departments),
      location: live(lookups.locations),
      loaner_pool: (pools.data ?? []).map((p) => ({ value: p.id, label: p.name })),
      stocktake: (stocktakes.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    } as Record<string, Choice[]>;
  }, [lookups, pools.data, stocktakes.data]);
}

function FilterField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm font-medium sm:max-w-72">
      <span id={id}>{label}</span>
      {children(id)}
    </div>
  );
}

/**
 * The filters of a report, generated from its definition (M5-RPT-01): a uuid of a kind that has a
 * picker (location, department, person, asset) uses it, other uuids a select of the catalogue, lists
 * a menu of checkboxes, enums a select, booleans a checkbox (default off) or Any / Yes / No, dates a
 * date field, numbers and text a field that applies a moment after typing stops.
 */
export function ReportFilters({
  filters,
  values,
  onChange,
}: {
  filters: readonly ReportFilter[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  const { t } = useI18n();
  const optionLabel = useOptionLabel();
  const choices = useRefChoices(filters);

  return (
    <div className="flex flex-wrap items-end gap-3" data-testid="report-filters">
      {filters.map((filter) => {
        const value = values[filter.key] ?? '';
        const set = (next: string) => onChange(filter.key, next);
        const label = filter.label;
        const fallback =
          filter.default !== null && filter.default !== undefined ? String(filter.default) : '';

        if (filter.type === 'boolean') {
          if (filter.default === false) {
            return (
              <div key={filter.key} className="flex min-h-(--size-control) items-center">
                <Checkbox
                  label={label}
                  checked={value === 'true'}
                  onCheckedChange={(on) => set(on === true ? 'true' : '')}
                />
              </div>
            );
          }
          return (
            <FilterField key={filter.key} label={label}>
              {() => (
                <Select
                  aria-label={label}
                  value={value || ANY}
                  onValueChange={(v) => set(v === ANY ? '' : v)}
                  options={[
                    { value: ANY, label: t('reports.filters.any') },
                    { value: 'true', label: t('reports.filters.yes') },
                    { value: 'false', label: t('reports.filters.no') },
                  ]}
                />
              )}
            </FilterField>
          );
        }

        if (isListFilter(filter)) {
          const options: Choice[] =
            filter.type === 'enum_list'
              ? (filter.options ?? []).map((o) => ({ value: o, label: optionLabel(o) }))
              : (choices[filter.ref ?? ''] ?? []);
          return (
            <FilterField key={filter.key} label={label}>
              {() => (
                <MultiSelect
                  label={label}
                  options={options}
                  value={listValues(value)}
                  onChange={(next) => set(next.join(','))}
                />
              )}
            </FilterField>
          );
        }

        if (filter.type === 'enum') {
          const options = (filter.options ?? []).map((o) => ({ value: o, label: optionLabel(o) }));
          return (
            <FilterField key={filter.key} label={label}>
              {() => (
                <Select
                  aria-label={label}
                  value={value || fallback || ANY}
                  onValueChange={(v) => set(v === ANY || v === fallback ? '' : v)}
                  options={
                    fallback
                      ? options
                      : [{ value: ANY, label: t('reports.filters.any') }, ...options]
                  }
                />
              )}
            </FilterField>
          );
        }

        if (filter.type === 'uuid') {
          return (
            <FilterField key={filter.key} label={label}>
              {() =>
                filter.ref === 'location' ? (
                  <LocationPicker aria-label={label} value={value} onChange={set} clearable />
                ) : filter.ref === 'department' ? (
                  <DepartmentPicker aria-label={label} value={value} onChange={set} clearable />
                ) : filter.ref === 'person' ? (
                  <PersonFilter label={label} value={value} onChange={set} />
                ) : filter.ref === 'asset' ? (
                  <AssetFilter label={label} value={value} onChange={set} />
                ) : (
                  <Select
                    aria-label={label}
                    value={value || ANY}
                    onValueChange={(v) => set(v === ANY ? '' : v)}
                    options={[
                      { value: ANY, label: t('reports.filters.any') },
                      ...(choices[filter.ref ?? ''] ?? []),
                    ]}
                  />
                )
              }
            </FilterField>
          );
        }

        if (filter.type === 'date') {
          return (
            <FilterField key={filter.key} label={label}>
              {() => (
                <Input
                  aria-label={label}
                  type="date"
                  value={value}
                  onChange={(e) => set(e.target.value)}
                />
              )}
            </FilterField>
          );
        }

        if (filter.type === 'integer') {
          const min = filter.min ?? 0;
          const max = filter.max ?? 1_000_000;
          return (
            <FilterField key={filter.key} label={label}>
              {() => (
                <DebouncedInput
                  aria-label={label}
                  type="number"
                  inputMode="numeric"
                  min={min}
                  max={max}
                  placeholder={fallback || undefined}
                  value={value}
                  onCommit={(next) => {
                    const typed = next.trim();
                    // a number outside the range is not sent (the API would refuse the page)
                    if (!typed || (/^\d+$/.test(typed) && +typed >= min && +typed <= max)) {
                      set(typed);
                    }
                  }}
                />
              )}
            </FilterField>
          );
        }

        return (
          <FilterField key={filter.key} label={label}>
            {() => (
              <DebouncedInput
                aria-label={label}
                type="search"
                value={value}
                onCommit={(next) => set(next.trim())}
              />
            )}
          </FilterField>
        );
      })}
    </div>
  );
}
