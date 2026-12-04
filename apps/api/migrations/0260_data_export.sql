-- 0260_data_export [M4-SHA-02; ED-63]: the full data export of an organisation (data portability, DPDP access
-- requests). An organisation-wide administrator asks for it (`POST /v1/data-exports`); a worker job
-- (`data_export.run`) reads every exported table of the organisation under RLS, page by page, writes one CSV per
-- entity, a JSON bundle, re-importable CSVs for the core entities and the original files into one zip archive
-- (streamed to a temporary file, never held in memory) and stores it through the StorageAdapter under a
-- tenant-prefixed key. A short-lived signed link is issued on request (`POST /v1/data-exports/{id}/download`) and
-- audited; the archive is deleted after DATA_EXPORT_RETENTION_DAYS (default 7) by `data_export.sweep`.
--
-- `app.data_export` is the state of the job, shared by the organisation's administrators (its history), not the
-- audit trail: `export.requested`, `export.downloaded`, `data_export.completed` and `data_export.failed` are in
-- app.audit_log. `phase` and `progress` are written by the worker in short transactions of their own while the job
-- runs, so the screen can show how far it is. `counts` holds the row count of every entity of the archive (its
-- manifest). At most one export of an organisation waits or runs at a time (partial unique index).
--
-- Tenant table: FORCE RLS and the tenant policy like every other one (create_tenant_table); app_user gets select,
-- insert, update (never delete: an expired export keeps its row as history, without its file).
-- Migration range 0260-0269 belongs to this change.

select app.create_tenant_table(
  'data_export',
  $body$
    requested_by  uuid not null,
    status        text not null default 'queued'
                  check (status in ('queued','running','succeeded','failed','expired')),
    phase         text check (phase is null or length(phase) <= 80),
    progress      integer not null default 0 check (progress between 0 and 100),
    counts        jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(counts) = 'object' and pg_column_size(counts) <= 16384),
    file_count    integer check (file_count is null or file_count >= 0),
    size_bytes    bigint check (size_bytes is null or size_bytes >= 0),
    filename      text check (filename is null or length(filename) <= 200),
    storage_key   text check (storage_key is null or storage_key like 'tenants/' || tenant_id::text || '/%'),
    error         text check (error is null or length(error) <= 500),
    started_at    timestamptz,
    completed_at  timestamptz,
    expires_at    timestamptz,
    foreign key (tenant_id, requested_by) references app.user_account (tenant_id, id),
    constraint data_export_file_state check ((status = 'succeeded') = (storage_key is not null) or status = 'expired')
  $body$,
  'select, insert, update'
);
-- (the constant expression keeps Prisma's introspection from reading a one-to-one relation into the partial index)
create unique index data_export_one_active_idx on app.data_export (tenant_id, (true)) where status in ('queued', 'running');
create index data_export_expiry_idx on app.data_export (tenant_id, expires_at) where status = 'succeeded';
