-- 0233_onboarding [M4-TOPS-03; ED-60]: the first-run set-up guide of an invited organisation and the activation
-- events of the beta metrics (plan decision 20).
--
-- 1. `app.tenant_onboarding`: one row per organisation (tenant table, FORCE RLS like every other one; the primary key
--    is the tenant id, so the row is found by the RLS context alone). It holds
--      - the set-up guide: its status (`open` while the owner works through it; `completed` when every step is done
--        or skipped; `dismissed` when hidden; `not_offered` for an organisation that never had it, e.g. one created
--        before this migration or the demo seed), when it was started, completed and dismissed, and the state of
--        each step (`steps`: {"details": {"state": "done", "at": "..."}, ...}; a missing key is a step still to do);
--      - the activation events: the first asset, the 100th asset (not archived), the first label sheet rendered.
--        Each is written ONCE (only while null) by the code path that causes it, in the same transaction.
--    bootstrapTenant creates the row with the guide `open` for every new organisation. A row that does not exist yet
--    (an organisation created before this migration) is created by the first activation event with the guide
--    `not_offered`, so an organisation that is already in use never gets the guide pushed at it; an administrator
--    can still open it from Settings.
-- 2. `identity.tenant_overview` (the operator console's snapshot, 0232) gains the activation timestamps and the
--    guide's status. The api copies them as the system when it refreshes the counts (one tenant transaction under
--    RLS, as for the counts), so the operator role still reads only control-plane tables (ED-58): no new grant.
--
-- No backfill: the owner role is bound by FORCE RLS, and an organisation's history is not a recorded event. An
-- organisation created before 0233 records its activation events from its next asset or label sheet on.
-- Migration range 0233-0239 belongs to this change.

create table app.tenant_onboarding (
  tenant_id              uuid primary key references app.tenant (id),
  guide_status           text not null default 'not_offered'
                           check (guide_status in ('open', 'completed', 'dismissed', 'not_offered')),
  steps                  jsonb not null default '{}'::jsonb check (jsonb_typeof(steps) = 'object'),
  guide_started_at       timestamptz,
  guide_completed_at     timestamptz,
  guide_dismissed_at     timestamptz,
  first_asset_at         timestamptz,
  hundred_assets_at      timestamptz,
  first_label_printed_at timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  version                integer not null default 1
);
select app.apply_tenant_conventions('app.tenant_onboarding', 'select, insert, update', 'tenant_id');

alter table identity.tenant_overview
  add column first_asset_at         timestamptz,
  add column hundred_assets_at      timestamptz,
  add column first_label_printed_at timestamptz,
  add column guide_status           text
    check (guide_status is null or guide_status in ('open', 'completed', 'dismissed', 'not_offered')),
  add column guide_started_at       timestamptz,
  add column guide_completed_at     timestamptz,
  add column guide_dismissed_at     timestamptz;
comment on table identity.tenant_overview is
  'non-tenant: operator console snapshot of an organisation (name, aggregate counts, first owner, activation timestamps and set-up guide status); counts and timestamps only, refreshed by the system';
