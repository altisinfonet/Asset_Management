#!/usr/bin/env bash
# Seeds the performance dataset (M1-CI-05): PERF_ASSETS assets (default 50,000) in EACH demo tenant
# (Acme and Globex), so "2 x 50,000 assets, a second large tenant present" holds when
# scripts/ci/perf-check.mjs measures the registry budgets as the demo Viewer of Acme.
#
#   scripts/ci/perf-seed.sh                              # 2 x 50,000 into the stack of COMPOSE_PROJECT=ci-perf
#   COMPOSE_PROJECT=atm1 PERF_ASSETS=2000 scripts/ci/perf-seed.sh
#
# Environment (all optional):
#   COMPOSE_PROJECT   compose project of the running stack      (default: ci-perf)
#   PERF_ASSETS       assets per tenant                         (default: 50000)
#   PERF_TENANTS      space separated demo tenant slugs         (default: "acme globex")
#   PERF_M5           1 = also the M5 data model (scripts/ci/perf-seed-m5.sql), 0 = assets only (default: 1)
#   PERF_LICENSES     licences per tenant, 10 active seats each  (default: 5000)
#   PERF_AUDIT        audit log rows per tenant, over 12 months  (default: 300000)
#   PERF_HISTORY      asset history rows per tenant              (default: 200000)
#   PERF_DELIVERIES   webhook deliveries of one endpoint of the FIRST tenant (default: 100000)
#
# One INSERT .. SELECT generate_series per tenant, run as the Postgres superuser inside the postgres
# container (RLS does not apply to it, so every row carries its tenant_id explicitly). It reuses the
# tenant's own demo categories, models, vendors and status labels, so the rows are valid registry data.
# Idempotent: tags are `PERF-000001 ...`; a second run adds nothing (it tops up to PERF_ASSETS).
# M5-QA-01 (AUDIT B.76): with PERF_M5=1 each tenant also gets places for the PERF assets, 3,000 people, 10,000 open
# and 20,000 returned check-outs, 5,000 repairs, PERF_LICENSES licences with 10 active seats each (people and assets),
# a year of asset history and audit log (2 x 300,000 = 600,000 audit rows) and, in the first tenant, one webhook
# endpoint with PERF_DELIVERIES deliveries.
# Ends with VACUUM ANALYZE so the planner statistics are those of a settled table.
set -euo pipefail
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")/../.."
PROJECT="${COMPOSE_PROJECT:-ci-perf}"
N="${PERF_ASSETS:-50000}"
TENANTS="${PERF_TENANTS:-acme globex}"
M5="${PERF_M5:-1}"
LICENSES="${PERF_LICENSES:-5000}"
AUDIT="${PERF_AUDIT:-300000}"
HISTORY="${PERF_HISTORY:-200000}"
DELIVERIES="${PERF_DELIVERIES:-100000}"
compose() { docker compose -p "$PROJECT" "$@"; }
psql_() { compose exec -T postgres psql -U postgres -d app -v ON_ERROR_STOP=1 -X -q "$@"; }

for slug in $TENANTS; do
  tenant="$(psql_ -At -c "select tenant_id from identity.tenant_directory where slug = '$slug'")"
  [ -n "$tenant" ] || { echo "[perf-seed] no demo tenant '$slug' (is SEED_DEMO_DATA on?)" >&2; exit 1; }
  # ED-77 (no exemption: every organisation is on a plan, Free by default): the perf organisations are given an
  # Enterprise plan with an active-asset override through the real plan table, as an operator's Plan action would.
  # Enterprise's API rate is by agreement, so the perf check's API key runs at the stack's RATE_LIMIT_PER_MINUTE.
  psql_ -c "insert into identity.tenant_plan (tenant_id, plan_key, payment, asset_limit, note, updated_by)
            values ('$tenant', 'enterprise', 'invoiced', 10000000, 'perf dataset', 'perf-seed')
            on conflict (tenant_id) do update set plan_key = 'enterprise', payment = 'invoiced', asset_limit = 10000000"
  echo "[perf-seed] $slug ($tenant): topping up to $N perf assets"
  psql_ -v tenant="$tenant" -v n="$N" <<'SQL'
select set_config('app.tenant_id', :'tenant', false) as _ \gset
with have as (
  select count(*)::int as c from app.asset where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%'
), pairs as (
  -- model -> its category; the asset takes both, so the pair is always consistent
  select array_agg(id order by id) as models, array_agg(category_id order by id) as cats
    from app.asset_model where tenant_id = :'tenant'::uuid and archived_at is null
), vend as (
  select array_agg(id order by id) as v from app.vendor where tenant_id = :'tenant'::uuid and archived_at is null
), st as (
  select array_agg(id order by id) as s from app.status_label where tenant_id = :'tenant'::uuid and archived_at is null
)
insert into app.asset (id, tenant_id, company_id, asset_tag, name, serial, category_id, model_id, vendor_id, status_id,
                       purchase_date, purchase_cost_minor, currency, warranty_end, order_number, notes, custom_data,
                       created_at, updated_at, archived_at)
select gen_random_uuid(), :'tenant'::uuid,
       (select id from app.company where tenant_id = :'tenant'::uuid and is_default limit 1),
       'PERF-' || lpad(g::text, 6, '0'),
       (array['ThinkPad','Latitude','MacBook','EliteBook','UltraSharp','iPhone','Catalyst','LaserJet'])[1 + g % 8] || ' device ' || g,
       'SN' || upper(substr(md5(g::text), 1, 10)),
       pairs.cats[1 + g % cardinality(pairs.cats)], pairs.models[1 + g % cardinality(pairs.models)],
       vend.v[1 + g % cardinality(vend.v)], st.s[1 + (g * 31) % cardinality(st.s)],
       date '2022-01-01' + (g % 1400), 50000 + (g % 200) * 500, 'USD', date '2025-01-01' + (g % 1000),
       'PO-' || (1000 + g % 400),
       case when g % 10 = 0 then 'Imaged with the standard build; asset sticker on the lid.' else null end,
       jsonb_build_object('os', (array['macOS','Windows 11','Ubuntu'])[1 + g % 3], 'cost_center', 'CC-' || (g % 20)),
       now() - (g * 13 || ' seconds')::interval, now() - (g * 13 || ' seconds')::interval,
       case when g % 33 = 0 then now() else null end
  from have, pairs, vend, st, generate_series(have.c + 1, :n::int) g
 where cardinality(pairs.models) > 0;
SQL
done

if [ "$M5" = "1" ]; then
  first=1
  for slug in $TENANTS; do
    tenant="$(psql_ -At -c "select tenant_id from identity.tenant_directory where slug = '$slug'")"
    d=0; [ "$first" = "1" ] && d="$DELIVERIES"; first=0
    echo "[perf-seed] $slug: M5 data model ($LICENSES licences, $AUDIT audit rows, $HISTORY history rows, $d deliveries)"
    psql_ -v tenant="$tenant" -v licenses="$LICENSES" -v audit="$AUDIT" -v history="$HISTORY" -v deliveries="$d"       < scripts/ci/perf-seed-m5.sql
  done
fi

echo "[perf-seed] analyzing"
psql_ -c 'vacuum (analyze) app.asset' -c 'vacuum (analyze) app.asset_model' -c 'vacuum (analyze) app.status_label'
if [ "$M5" = "1" ]; then
  for t in person assignment maintenance_record license license_seat asset_history audit_log webhook_delivery webhook_endpoint; do
    psql_ -c "vacuum (analyze) app.$t"
  done
fi
for slug in $TENANTS; do
  c="$(psql_ -At -c "select count(*) from app.asset a join identity.tenant_directory d on d.tenant_id = a.tenant_id where d.slug = '$slug' and a.asset_tag like 'PERF-%'")"
  echo "[perf-seed] $slug: $c perf assets"
done
