'use client';

import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { auditApi } from '@/lib/audit/api';
import { humanise } from '@/lib/audit/entities';
import { hasAuditFilters, type AuditViewState } from '@/lib/audit/view';
import { useAuth } from '@/lib/auth/auth-context';
import { usersApi } from '@/lib/registry/api';

const ANY = '__any';

/**
 * The audit log's filters (M5-AUD-01): who (a user of the organisation), the kind of actor, the kind
 * of record, the action and a date range; one record chosen from an entry shows as a removable chip.
 * Every change goes to the address through `onChange`.
 */
export function AuditFilters({
  view,
  recordName,
  onChange,
}: {
  view: AuditViewState;
  /** The name of the chosen record (`entity_id`), when it is known. */
  recordName: string | null;
  onChange: (patch: Partial<AuditViewState>) => void;
}) {
  const { t } = useI18n();
  const { can } = useAuth();
  const facets = useQuery({
    queryKey: ['audit-log', 'facets'],
    queryFn: () => auditApi.facets(),
    staleTime: 60_000,
  });
  const users = useQuery({
    queryKey: ['audit-log', 'users'],
    queryFn: () => usersApi.list({ limit: 200 }),
    enabled: can('user:read'),
    staleTime: 60_000,
  });
  const userOptions = useMemo(
    () =>
      (users.data?.data ?? []).map((u) => ({
        value: u.id,
        label: u.display_name || u.email,
        description: u.display_name ? u.email : undefined,
      })),
    [users.data],
  );
  const entityTypes = facets.data?.entity_types ?? [];
  const actions = facets.data?.actions ?? [];
  // a value from the address that the facets do not list (yet) is still offered
  const withCurrent = (list: string[], current: string) =>
    current && !list.includes(current) ? [current, ...list] : list;
  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;

  return (
    <section
      aria-label={t('audit.filters.heading')}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="audit-actor" className="text-sm font-medium">
            {t('audit.filters.actor')}
          </label>
          <Combobox
            id="audit-actor"
            options={userOptions}
            value={view.actor || null}
            loading={users.isLoading}
            placeholder={t('audit.filters.actorPlaceholder')}
            emptyText={t('audit.filters.actorEmpty')}
            loadingText={t('common.loading')}
            clearLabel={t('audit.filters.clearActor')}
            onValueChange={(next) => onChange({ actor: next ?? '' })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="audit-actor-type" className="text-sm font-medium">
            {t('audit.filters.actorType')}
          </label>
          <Select
            id="audit-actor-type"
            value={view.actorType || ANY}
            onValueChange={(next) =>
              onChange({ actorType: next === ANY ? '' : (next as AuditViewState['actorType']) })
            }
            options={[
              { value: ANY, label: t('audit.actorTypes.all') },
              { value: 'user', label: t('audit.actorTypes.user') },
              { value: 'api_key', label: t('audit.actorTypes.api_key') },
              { value: 'integration', label: t('audit.actorTypes.integration') },
              { value: 'system', label: t('audit.actorTypes.system') },
              { value: 'support', label: t('audit.actorTypes.support') },
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="audit-entity-type" className="text-sm font-medium">
            {t('audit.filters.entityType')}
          </label>
          <Select
            id="audit-entity-type"
            value={view.entityType || ANY}
            onValueChange={(next) =>
              // another kind of record cannot keep the chosen record
              onChange({ entityType: next === ANY ? '' : next, entityId: '' })
            }
            options={[
              { value: ANY, label: t('audit.filters.anyEntityType') },
              ...withCurrent(entityTypes, view.entityType).map((type) => ({
                value: type,
                label: humanise(type),
              })),
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="audit-action" className="text-sm font-medium">
            {t('audit.filters.action')}
          </label>
          <Select
            id="audit-action"
            value={view.action || ANY}
            onValueChange={(next) => onChange({ action: next === ANY ? '' : next })}
            options={[
              { value: ANY, label: t('audit.filters.anyAction') },
              ...withCurrent(actions, view.action).map((action) => ({
                value: action,
                label: `${humanise(action)} (${action})`,
              })),
            ]}
          />
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="audit-from" className="text-sm font-medium">
              {t('audit.filters.from')}
            </label>
            <Input
              id="audit-from"
              type="date"
              value={view.from}
              max={view.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="audit-to" className="text-sm font-medium">
              {t('audit.filters.to')}
            </label>
            <Input
              id="audit-to"
              type="date"
              value={view.to}
              min={view.from || undefined}
              invalid={badRange}
              aria-describedby={badRange ? 'audit-range-error' : undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </div>
        </div>
      </div>
      {badRange ? (
        <p id="audit-range-error" className="text-sm text-danger-text">
          {t('audit.filters.toBeforeFrom')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {view.entityId ? (
          <span
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-primary-subtle py-0.5 pr-0.5 pl-2 text-sm text-primary-text"
            data-testid="audit-record-chip"
          >
            <span className="truncate">
              {t('audit.filters.record', { name: recordName ?? view.entityId.slice(0, 8) })}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('audit.filters.removeRecord')}
              onClick={() => onChange({ entityId: '' })}
            >
              <X aria-hidden className="size-4" />
            </Button>
          </span>
        ) : null}
        {hasAuditFilters(view) ? (
          <Button
            size="sm"
            variant="link"
            onClick={() =>
              onChange({
                actor: '',
                actorType: '',
                entityType: '',
                entityId: '',
                action: '',
                from: '',
                to: '',
              })
            }
          >
            {t('audit.filters.clear')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
