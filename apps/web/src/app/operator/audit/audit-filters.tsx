'use client';

import { X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import type { Operator, OperatorOrganisation } from '@/lib/operator/api';
import {
  actionLabel,
  OPERATOR_ACTION_GROUPS,
  type OperatorActionGroup,
} from '@/lib/operator/audit-labels';
import {
  EMPTY_OPERATOR_AUDIT_VIEW,
  hasOperatorAuditFilters,
  type OperatorAuditView,
} from '@/lib/operator/audit-view';

const ANY = '__any';

/**
 * The operator audit log's filters: operator, organisation (also the link on an organisation's row), action (in
 * groups), outcome and a date range, the support session chosen from an entry (a removable chip), and whether the
 * requests of each support session are grouped. Every change goes to the address through `onChange`.
 */
export function OperatorAuditFilters({
  view,
  operators,
  organisations,
  loadingLists,
  onChange,
}: {
  view: OperatorAuditView;
  operators: Operator[];
  organisations: OperatorOrganisation[];
  loadingLists: boolean;
  onChange: (patch: Partial<OperatorAuditView>) => void;
}) {
  const { t } = useI18n();
  const operatorOptions = useMemo(
    () => operators.map((o) => ({ value: o.id, label: o.display_name, description: o.email })),
    [operators],
  );
  const organisationOptions = useMemo(
    () => organisations.map((o) => ({ value: o.id, label: o.name, description: o.slug })),
    [organisations],
  );
  const actionOptions = useMemo(
    () => [
      { value: ANY, label: t('operator.audit.filters.anyAction') },
      ...(Object.keys(OPERATOR_ACTION_GROUPS) as OperatorActionGroup[]).flatMap((group) =>
        OPERATOR_ACTION_GROUPS[group].map((action) => ({
          value: action,
          label: actionLabel(t, action),
          group: t(`operator.audit.actionGroups.${group}`),
        })),
      ),
    ],
    [t],
  );
  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;

  return (
    <section
      aria-label={t('operator.audit.filters.heading')}
      className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-audit-operator" className="text-sm font-medium">
            {t('operator.audit.filters.operator')}
          </label>
          <Combobox
            id="op-audit-operator"
            options={operatorOptions}
            value={view.operator || null}
            loading={loadingLists}
            placeholder={t('operator.audit.filters.operatorPlaceholder')}
            emptyText={t('operator.audit.filters.operatorEmpty')}
            loadingText={t('common.loading')}
            clearLabel={t('operator.audit.filters.clearOperator')}
            onValueChange={(next) => onChange({ operator: next ?? '' })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-audit-organisation" className="text-sm font-medium">
            {t('operator.audit.filters.organisation')}
          </label>
          <Combobox
            id="op-audit-organisation"
            options={organisationOptions}
            value={view.organisation || null}
            loading={loadingLists}
            placeholder={t('operator.audit.filters.organisationPlaceholder')}
            emptyText={t('operator.audit.filters.organisationEmpty')}
            loadingText={t('common.loading')}
            clearLabel={t('operator.audit.filters.clearOrganisation')}
            onValueChange={(next) => onChange({ organisation: next ?? '' })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-audit-action" className="text-sm font-medium">
            {t('operator.audit.filters.action')}
          </label>
          <Select
            id="op-audit-action"
            value={view.action || ANY}
            onValueChange={(next) =>
              onChange({ action: next === ANY ? '' : (next as OperatorAuditView['action']) })
            }
            options={actionOptions}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-audit-outcome" className="text-sm font-medium">
            {t('operator.audit.filters.outcome')}
          </label>
          <Select
            id="op-audit-outcome"
            value={view.outcome || ANY}
            onValueChange={(next) =>
              onChange({ outcome: next === ANY ? '' : (next as OperatorAuditView['outcome']) })
            }
            options={[
              { value: ANY, label: t('operator.audit.filters.anyOutcome') },
              { value: 'succeeded', label: t('operator.audit.outcome.succeeded') },
              { value: 'failed', label: t('operator.audit.outcome.failed') },
            ]}
          />
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="op-audit-from" className="text-sm font-medium">
              {t('operator.audit.filters.from')}
            </label>
            <Input
              id="op-audit-from"
              type="date"
              value={view.from}
              max={view.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="op-audit-to" className="text-sm font-medium">
              {t('operator.audit.filters.to')}
            </label>
            <Input
              id="op-audit-to"
              type="date"
              value={view.to}
              min={view.from || undefined}
              invalid={badRange}
              aria-describedby={badRange ? 'op-audit-range-error' : undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </div>
        </div>
        <div className="flex min-w-0 items-end pb-2">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={view.group}
              onCheckedChange={(checked) => onChange({ group: checked === true })}
            />
            {t('operator.audit.filters.group')}
          </label>
        </div>
      </div>
      {badRange ? (
        <p id="op-audit-range-error" className="text-sm text-danger-text">
          {t('operator.audit.filters.toBeforeFrom')}
        </p>
      ) : null}
      {view.session || hasOperatorAuditFilters(view) ? (
        <div className="flex flex-wrap items-center gap-2">
          {view.session ? (
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-primary-subtle py-0.5 pr-0.5 pl-2 text-sm text-primary-text"
              data-testid="op-audit-session-chip"
            >
              <span className="truncate">
                {t('operator.audit.filters.session', { id: view.session.slice(0, 8) })}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('operator.audit.filters.removeSession')}
                onClick={() => onChange({ session: '' })}
              >
                <X aria-hidden className="size-4" />
              </Button>
            </span>
          ) : null}
          {hasOperatorAuditFilters(view) ? (
            <Button
              size="sm"
              variant="link"
              onClick={() => onChange({ ...EMPTY_OPERATOR_AUDIT_VIEW, group: view.group })}
            >
              {t('operator.audit.filters.clear')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
