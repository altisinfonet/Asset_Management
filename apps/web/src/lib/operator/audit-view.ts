import { nextDay } from '@/lib/audit/view';
import { OPERATOR_ACTIONS, type OperatorAuditAction } from './audit-labels';

/**
 * The operator audit log's filters, kept in the address so a reload or a copied link opens the same view (like
 * Settings > Audit log). `organisation` is also the link on an organisation's row in the console
 * (`routes.operatorAudit(id)`). Dates are UTC days, `from` and `to` both inclusive. `group` is on unless the
 * address says `group=off`.
 */
export interface OperatorAuditView {
  organisation: string;
  operator: string;
  action: '' | OperatorAuditAction;
  outcome: '' | 'succeeded' | 'failed';
  from: string;
  to: string;
  session: string;
  group: boolean;
}

export const EMPTY_OPERATOR_AUDIT_VIEW: OperatorAuditView = {
  organisation: '',
  operator: '',
  action: '',
  outcome: '',
  from: '',
  to: '',
  session: '',
  group: true,
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uuid = (v: string | null) => (v && UUID.test(v) ? v : '');
const day = (v: string | null) => (v && DAY.test(v) ? v : '');

/** Reads the filters from the address; values that cannot be right are dropped. */
export function operatorAuditViewFromParams(params: {
  get(name: string): string | null;
}): OperatorAuditView {
  const action = params.get('action') ?? '';
  const outcome = params.get('outcome') ?? '';
  return {
    organisation: uuid(params.get('organisation')),
    operator: uuid(params.get('operator')),
    action: (OPERATOR_ACTIONS as readonly string[]).includes(action)
      ? (action as OperatorAuditAction)
      : '',
    outcome: outcome === 'succeeded' || outcome === 'failed' ? outcome : '',
    from: day(params.get('from')),
    to: day(params.get('to')),
    session: uuid(params.get('session')),
    group: params.get('group') !== 'off',
  };
}

/** The address (query string) of a view; empty filters are left out. */
export function operatorAuditParamsFromView(view: OperatorAuditView): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of [
    'organisation',
    'operator',
    'action',
    'outcome',
    'from',
    'to',
    'session',
  ] as const) {
    if (view[key]) params.set(key, view[key]);
  }
  if (!view.group) params.set('group', 'off');
  return params;
}

export interface OperatorAuditFilters {
  organisation_id?: string;
  operator_id?: string;
  action?: OperatorAuditAction;
  outcome?: 'succeeded' | 'failed';
  from?: string;
  to?: string;
  support_session_id?: string;
}

/** The filters of `GET /v1/operator/audit-events` (and its export): `to` up to the end of its day. */
export function operatorAuditQuery(view: OperatorAuditView): OperatorAuditFilters {
  const q: OperatorAuditFilters = {};
  if (view.organisation) q.organisation_id = view.organisation;
  if (view.operator) q.operator_id = view.operator;
  if (view.action) q.action = view.action;
  if (view.outcome) q.outcome = view.outcome;
  if (view.from) q.from = `${view.from}T00:00:00.000Z`;
  if (view.to) q.to = `${nextDay(view.to)}T00:00:00.000Z`;
  if (view.session) q.support_session_id = view.session;
  return q;
}

/** True when a filter narrows the list (grouping is a way of showing it, not a filter). */
export const hasOperatorAuditFilters = (view: OperatorAuditView): boolean =>
  (['organisation', 'operator', 'action', 'outcome', 'from', 'to', 'session'] as const).some(
    (key) => view[key] !== '',
  );
