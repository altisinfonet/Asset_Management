-- 0360_snipeit_importer [M5-SNIPE-01..05; ED-71]: the Snipe-IT importer, its connections and its id crosswalk.
--
-- `app.integration_connection` is a connection to an outside system (provider `snipeit` for now): a label, the base
-- URL, the credential (the Snipe-IT API token) ENVELOPE-ENCRYPTED by the api (`credential_secret`, the SecretBox format
-- of M1-PLAT-08 bound to the context `integration-credential:<tenant>:<connection id>`; never stored in clear, never
-- returned by any endpoint: the API answers `has_credential` only), the id of the master key that wrapped it
-- (`key_id`, for rotation), the request budget the source allows (`rate_per_minute`, `page_size`: Snipe-IT hosted Basic
-- is 120 requests a minute and 500 rows a page; a self-hosted source may raise both). `saved` is the admin's EXPLICIT
-- opt-in to keep it for repeat imports; a one-off connection (`saved = false`) is DELETED (row and credential) when
-- its run completes or is cancelled, and by the sweep a day after its run failed. Rows are deleted, not archived.
--
-- `app.snipeit_run` is one import from a Snipe-IT instance: the state machine (fetching -> fetched -> dry_running ->
-- dry_run_done -> committing -> completed | failed | cancelled), the selected object types, the per-object-type
-- checkpoints of the fetch and of the commit (`checkpoint`, so a run resumes where it stopped after a crash or a
-- restart), the reconciliation counters (`counts`: source / staged / created / updated / skipped / errors with
-- reasons, per object type), the child imports whose rows go through the M2 dry run and commit (`child_jobs`), the
-- request counters and the back-off (`next_request_at`). `connection_id` is set null when the connection is deleted.
--
-- `app.snipeit_record` is the staging area of a run: one source object (its JSON as the Snipe-IT API returned it,
-- trimmed) per (run, object type, Snipe-IT id). A licence key never sits in `data`: it is stored envelope-encrypted
-- in `key_secret` (bound to the run and the record). The rows of a run are deleted as soon as the run ends.
--
-- `app.external_ref` is the crosswalk "this Snipe-IT object is that record of ours", per source instance: what makes
-- a re-run update the records of the first run instead of creating them again (ED-71). Assets also carry
-- `external_source = 'snipeit'` / `external_id` on the asset row itself (0005).
--
-- Expand-only (ED-64): new tables and indexes; the import_job source CHECK is widened (every existing row valid).
-- No permission migration: `integration:manage` is held by the Administrator through `*` only (ED-71).
-- Tenant tables: FORCE RLS and the tenant policy through `create_tenant_table` / `apply_tenant_conventions`
-- (app_retention gets SELECT and DELETE, 0241). Migration range 0360-0379 belongs to the Snipe-IT importer.

-- -----------------------------------------------------------------------------
-- Connections
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'integration_connection',
  $body$
    provider           text not null check (provider in ('snipeit')),
    label              text not null check (length(btrim(label)) between 1 and 100),
    base_url           text not null check (base_url ~ '^https?://' and length(base_url) <= 2000),
    credential_secret  bytea not null check (octet_length(credential_secret) between 1 and 16384),
    key_id             text not null check (length(key_id) between 1 and 64),
    saved              boolean not null default false,
    rate_per_minute    integer not null default 120 check (rate_per_minute between 1 and 6000),
    page_size          integer not null default 500 check (page_size between 1 and 5000),
    last_tested_at     timestamptz,
    last_test_ok       boolean,
    last_test_detail   text check (last_test_detail is null or length(last_test_detail) <= 500)
  $body$,
  'select, insert, update, delete'
);
create unique index integration_connection_label_uq
  on app.integration_connection (tenant_id, provider, lower(btrim(label))) where saved;

-- -----------------------------------------------------------------------------
-- Runs
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'snipeit_run',
  $body$
    connection_id      uuid,
    requested_by       uuid not null,
    state              text not null default 'fetching'
                       check (state in ('fetching','fetched','dry_running','dry_run_done','committing',
                                        'completed','failed','cancelled')),
    -- the phase a failed run failed in (resume goes back to it)
    failed_phase       text check (failed_phase is null or failed_phase in ('fetching','dry_running','committing')),
    base_url           text not null check (length(base_url) <= 2000),
    -- the source instance (normalised base URL): the key of the crosswalk
    source_key         text not null check (length(source_key) between 1 and 300),
    objects            text[] not null,
    include_history    boolean not null default false,
    include_files      boolean not null default false,
    stage              text check (stage is null or length(stage) <= 64),
    checkpoint         jsonb not null default '{}'::jsonb
                       check (jsonb_typeof(checkpoint) = 'object' and pg_column_size(checkpoint) <= 262144),
    counts             jsonb not null default '{}'::jsonb
                       check (jsonb_typeof(counts) = 'object' and pg_column_size(counts) <= 262144),
    child_jobs         jsonb not null default '{}'::jsonb check (jsonb_typeof(child_jobs) = 'object'),
    estimate           jsonb check (estimate is null or jsonb_typeof(estimate) = 'object'),
    requests_made      integer not null default 0 check (requests_made >= 0),
    throttled          integer not null default 0 check (throttled >= 0),
    next_request_at    timestamptz,
    dry_run_digest     text check (dry_run_digest is null or dry_run_digest ~ '^[0-9a-f]{64}$'),
    cancel_requested   boolean not null default false,
    error              text check (error is null or length(error) <= 1000),
    started_at         timestamptz,
    fetched_at         timestamptz,
    dry_run_at         timestamptz,
    committed_at       timestamptz,
    finished_at        timestamptz,
    foreign key (tenant_id, requested_by) references app.user_account (tenant_id, id),
    foreign key (tenant_id, connection_id) references app.integration_connection (tenant_id, id)
      on delete set null (connection_id),
    constraint snipeit_run_commit_needs_digest check (
      state not in ('committing','completed') or dry_run_digest is not null)
  $body$,
  'select, insert, update'
);
create index snipeit_run_state_idx on app.snipeit_run (tenant_id, state, updated_at)
  where state in ('fetching','dry_running','committing');
create index snipeit_run_connection_idx on app.snipeit_run (tenant_id, connection_id)
  where connection_id is not null;

-- -----------------------------------------------------------------------------
-- Staging: the source objects of a run
-- -----------------------------------------------------------------------------

create table app.snipeit_record (
  tenant_id     uuid not null references app.tenant (id),
  run_id        uuid not null,
  object_type   text not null check (object_type ~ '^[a-z_]{1,40}$'),
  external_id   text not null check (length(external_id) between 1 and 100),
  data          jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 262144),
  key_secret    bytea check (key_secret is null or octet_length(key_secret) between 1 and 16384),
  fetched_at    timestamptz not null default now(),
  primary key (tenant_id, run_id, object_type, external_id),
  foreign key (tenant_id, run_id) references app.snipeit_run (tenant_id, id)
);
-- delete: the staging of a run is deleted when the run ends
select app.apply_tenant_conventions('app.snipeit_record', 'select, insert, update, delete');

-- -----------------------------------------------------------------------------
-- Crosswalk: source object -> our record
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'external_ref',
  $body$
    source        text not null check (source in ('snipeit')),
    source_key    text not null check (length(source_key) between 1 and 300),
    object_type   text not null check (object_type ~ '^[a-z_]{1,40}$'),
    external_id   text not null check (length(external_id) between 1 and 100),
    entity_type   text not null check (entity_type ~ '^[a-z_]{1,40}$'),
    entity_id     uuid not null,
    run_id        uuid,
    foreign key (tenant_id, run_id) references app.snipeit_run (tenant_id, id)
  $body$,
  'select, insert, update'
);
create unique index external_ref_source_uq
  on app.external_ref (tenant_id, source, source_key, object_type, external_id);
create index external_ref_entity_idx on app.external_ref (tenant_id, entity_type, entity_id);
create index external_ref_run_idx on app.external_ref (tenant_id, run_id) where run_id is not null;

-- -----------------------------------------------------------------------------
-- Imports: the child imports of a Snipe-IT run (their rows go through the M2 dry run and commit). Widening the
-- CHECK keeps every existing row valid.
-- -----------------------------------------------------------------------------

alter table app.import_job drop constraint import_job_source_check,
  add constraint import_job_source_check
  check (source in ('csv', 'xlsx', 'google_admin_csv', 'snipeit'));
