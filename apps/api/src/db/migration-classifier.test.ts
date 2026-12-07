import { describe, expect, it } from 'vitest';
import {
  checkContractMarker,
  classifyAll,
  compareVersions,
  ENFORCED_AFTER,
  loadMigrationFiles,
  splitStatements,
  type Result,
} from '../../scripts/migration-classifier.mjs';
import { DEFAULT_MIGRATIONS_DIR } from './migrator.js';

/** The previous release's schema every fixture runs against (migration 0001, "released" in 0.1.0). */
const BASE = `
create schema app;
create table app.thing (
  id uuid primary key,
  tenant_id uuid not null,
  name text not null,
  status text not null default 'active' check (status in ('active', 'archived')),
  note text,
  size integer,
  check (size is null or size >= 0)
);
create unique index thing_name_uq on app.thing (tenant_id, name);
create index thing_note_idx on app.thing (tenant_id, note);
create function app.touch(p_id uuid, p_note text default null) returns integer language sql as $$ select 1 $$;
create trigger trg_touch_thing before update on app.thing for each row execute function app.touch_row();
create policy tenant_isolation on app.thing using (true);
create view app.v_thing with (security_invoker = true) as select id, name from app.thing;
`;

const RELEASES = new Map<string, Set<string>>([
  ['0.1.0', new Set(['0001'])],
  ['0.2.0', new Set(['0001', '0002'])],
]);

/** Classifies `sql` as migration 0300 after BASE (and an expand migration 0002 that shipped in 0.2.0). */
function run(sql: string, opts: { noTx?: boolean } = {}): Result[] {
  const files = [
    { id: '0001', file: '0001_base.sql', sql: BASE },
    { id: '0002', file: '0002_expand.sql', sql: 'alter table app.thing add column label text;' },
    {
      id: '0300',
      file: '0300_test.sql',
      sql: `${opts.noTx ? '-- migrate:no-transaction\n' : ''}${sql}`,
    },
  ];
  const report = classifyAll(files, { enforcedAfter: 260, releases: () => RELEASES });
  expect(report[2]!.enforced).toBe(true);
  return report[2]!.results;
}

const one = (sql: string, opts?: { noTx?: boolean }): Result => {
  const results = run(sql, opts);
  expect(results).toHaveLength(1);
  return results[0]!;
};

describe('migration classifier: statement splitting', () => {
  it('ignores semicolons in strings, quoted identifiers, dollar quotes and comments, and keeps the comments above a statement', () => {
    const sql = `
      -- first
      insert into app.thing (name) values ('a;b');  -- trailing
      /* block /* nested; */ still comment; */
      create function app.x() returns void language plpgsql as $fn$ begin drop table app.thing; end $fn$;
      select "semi;colon" from app.thing where note = E'it\\'s; fine';
      -- contract: something
      drop table app.thing;`;
    const st = splitStatements(sql);
    expect(st.map((s) => s.sk.split(' ')[0])).toEqual(['insert', 'create', 'select', 'drop']);
    expect(st[0]!.comments).toEqual(['first']);
    expect(st[1]!.comments).toEqual(['trailing', 'block /* nested; */ still comment;']);
    expect(st[1]!.bodies[0]).toContain('drop table app.thing');
    expect(st[2]!.sk).toContain('semi;colon');
    expect(st[3]!.comments).toEqual(['contract: something']);
  });

  it('reports an unterminated string', () => {
    expect(() => splitStatements("select 'abc")).toThrow(/unterminated string/);
  });
});

describe('migration classifier: expand', () => {
  it.each([
    [
      'a new table',
      'create table app.other (id uuid primary key, thing_id uuid references app.thing (id));',
    ],
    [
      'a tenant table through the helper',
      "select app.create_tenant_table('widget', $body$ name text not null, kind text check (kind in ('a','b')) $body$);",
    ],
    ['a nullable column', 'alter table app.thing add column colour text;'],
    [
      'a NOT NULL column with a constant default',
      "alter table app.thing add column colour text not null default 'red';",
    ],
    [
      'a NOT NULL column with a stable default (now())',
      'alter table app.thing add column seen_at timestamptz not null default now();',
    ],
    ['a new index', 'create index thing_size_idx on app.thing (tenant_id, size);'],
    ['dropping a non-unique index', 'drop index app.thing_note_idx;'],
    [
      'widening an IN-list check (drop + add with every old value)',
      "alter table app.thing drop constraint thing_status_check;\nalter table app.thing add constraint thing_status_check check (status in ('active', 'archived', 'lost'));",
    ],
    ['relaxing NOT NULL', 'alter table app.thing alter column name drop not null;'],
    ['setting a default', "alter table app.thing alter column note set default '';"],
    ['dropping a check (relaxes writes)', 'alter table app.thing drop constraint thing_check;'],
    ['a grant', 'grant select on app.thing to app_user;'],
    ['a comment', "comment on table app.thing is 'things';"],
    [
      'CREATE OR REPLACE of a function with the same arguments (names and defaults may differ)',
      'create or replace function app.touch(p uuid, q text) returns integer language sql as $$ select 2 $$;',
    ],
    [
      'a new overload of a function',
      'create function app.touch(p uuid) returns integer language sql as $$ select 3 $$;',
    ],
    ['a permissive policy', 'create policy extra on app.thing using (true);'],
    [
      'replacing a view',
      'create or replace view app.v_thing with (security_invoker = true) as select id, name, note from app.thing;',
    ],
    [
      'a foreign key through a new nullable column',
      'alter table app.thing add column parent_id uuid, add constraint thing_parent_fk foreign key (tenant_id, parent_id) references app.thing (tenant_id, id);',
    ],
    [
      'a check guarded by `new_column is null or`',
      "alter table app.thing add column moved_at timestamptz, add constraint thing_moved_check check (moved_at is null or status = 'archived');",
    ],
    [
      'a unique index including a new nullable column',
      'alter table app.thing add column ext_id text;\ncreate unique index thing_ext_uq on app.thing (tenant_id, ext_id);',
    ],
    ['FORCE row level security', 'alter table app.thing force row level security;'],
    [
      'a trigger dropped and re-created',
      'drop trigger trg_touch_thing on app.thing;\ncreate trigger trg_touch_thing before update on app.thing for each row execute function app.touch_row();',
    ],
    [
      'revoking PUBLIC on a function re-declared in the migration',
      'create or replace function app.touch(p_id uuid, p_note text) returns integer language sql as $$ select 1 $$;\nrevoke all on function app.touch(uuid, text) from public;',
    ],
    [
      'anything on a table created in the same migration (drop column, rename, NOT NULL)',
      'create table app.fresh (id uuid primary key, a text, b text);\nalter table app.fresh drop column a;\nalter table app.fresh rename column b to c;\nalter table app.fresh alter column c set not null;',
    ],
  ])('%s', (_name, sql) => {
    const results = run(sql);
    expect(results.map((r) => `${r.kind}: ${r.reason}`)).toEqual(
      results.map((r) => `expand: ${r.reason}`),
    );
    expect(results.flatMap((r) => r.problems)).toEqual([]);
  });

  it('CREATE INDEX CONCURRENTLY in a `-- migrate:no-transaction` file', () => {
    const r = one('create index concurrently thing_size_idx on app.thing (tenant_id, size);', {
      noTx: true,
    });
    expect(r.kind).toBe('expand');
    expect(r.problems).toEqual([]);
  });

  it('warns (does not fail) about an index built without CONCURRENTLY on an existing table', () => {
    const r = one('create index thing_size_idx on app.thing (tenant_id, size);');
    expect(r.warnings.join()).toMatch(/without CONCURRENTLY/);
    expect(r.problems).toEqual([]);
  });
});

describe('migration classifier: contract', () => {
  it.each([
    ['dropping a column', 'alter table app.thing drop column note;', /drops column note/],
    ['renaming a column', 'alter table app.thing rename column note to remark;', /renames/],
    ['renaming the table', 'alter table app.thing rename to things;', /renames the table/],
    [
      'a NOT NULL column without a default',
      'alter table app.thing add column colour text not null;',
      /NOT NULL column colour without a default/,
    ],
    [
      'SET NOT NULL on an existing column',
      'alter table app.thing alter column note set not null;',
      /NOT NULL/,
    ],
    ['a type change', 'alter table app.thing alter column size type bigint;', /changes the type/],
    [
      'narrowing an IN-list check',
      "alter table app.thing drop constraint thing_status_check;\nalter table app.thing add constraint thing_status_check check (status in ('active'));",
      /narrows check thing_status_check: removes 'archived'/,
    ],
    [
      'a new check on existing columns',
      'alter table app.thing add constraint thing_name_len check (length(name) < 10);',
      /new check/,
    ],
    [
      'a new foreign key on existing columns',
      'alter table app.thing add constraint thing_fk foreign key (tenant_id, id) references app.thing (tenant_id, id);',
      /new foreign key/,
    ],
    [
      'a unique index on existing columns',
      'create unique index thing_note_uq on app.thing (tenant_id, note);',
      /new unique index/,
    ],
    [
      'dropping a unique index',
      'drop index app.thing_name_uq;',
      /drops unique index app.thing_name_uq/,
    ],
    ['dropping a table', 'drop table app.thing;', /drops table app.thing/],
    ['dropping a view', 'drop view app.v_thing;', /drops view/],
    ['dropping a function', 'drop function app.touch(uuid, text);', /drops app.touch\(uuid,text\)/],
    ['dropping a trigger', 'drop trigger trg_touch_thing on app.thing;', /drops trigger/],
    [
      'dropping a default',
      'alter table app.thing alter column status drop default;',
      /drops the default/,
    ],
    ['revoking from the runtime role', 'revoke select on app.thing from app_user;', /revokes/],
    ['TRUNCATE', 'truncate app.thing;', /empties app.thing/],
    [
      'a restrictive policy',
      'create policy only_mine on app.thing as restrictive using (false);',
      /restrictive policy/,
    ],
    ['dropping a policy', 'drop policy tenant_isolation on app.thing;', /drops policy/],
    [
      'turning a trigger off for good',
      'alter table app.thing disable trigger trg_touch_thing;',
      /turns trigger/,
    ],
  ])('%s', (_name, sql, reason) => {
    const results = run(sql);
    const contract = results.filter((r) => r.kind === 'contract');
    expect(contract).toHaveLength(1);
    expect(contract[0]!.reason).toMatch(reason);
    expect(contract[0]!.problems.join('\n')).toMatch(
      /contract step without a marker[\s\S]*Split it[\s\S]*-- contract:/,
    );
  });
});

describe('migration classifier: data and unknown', () => {
  it.each([
    [
      "insert into app.thing (id, tenant_id, name) values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'x');",
      /changes rows/,
    ],
    ["update app.thing set note = '' where note is null;", /changes rows of app.thing/],
    ['delete from app.thing where false;', /changes rows/],
    ['select app.recount();', /runs a query/],
  ])('data: %s', (sql, reason) => {
    const r = one(sql);
    expect(r.kind).toBe('data');
    expect(r.reason).toMatch(reason);
    expect(r.problems).toEqual([]);
  });

  it('a backfill UPDATE of an existing table warns about locks and FORCE RLS', () => {
    expect(one("update app.thing set note = '';").warnings.join()).toMatch(
      /worker job per tenant[\s\S]*FORCE RLS/,
    );
  });

  it('a disable / enable trigger pair around a data step is data', () => {
    const results = run(
      "alter table app.thing disable trigger trg_touch_thing;\nupdate app.thing set note = '';\nalter table app.thing enable trigger trg_touch_thing;",
    );
    expect(results.map((r) => r.kind)).toEqual(['data', 'data', 'expand']);
  });

  it.each([
    ['do $$ begin perform 1; end $$;', /DO block/],
    ['alter policy tenant_isolation on app.thing using (false);', /changes a policy/],
    ['begin;', /transaction control/],
    ['security label on table app.thing is null;', /not recognised/],
  ])('unknown: %s', (sql, reason) => {
    const r = one(sql);
    expect(r.kind).toBe('unknown');
    expect(r.reason).toMatch(reason);
    expect(r.problems.join()).toMatch(/-- compatible:/);
  });
});

describe('migration classifier: markers and lock rules', () => {
  it('accepts a contract marker naming an earlier migration and a tagged release that contained it', () => {
    const r = one(
      '-- contract: drop thing.label (expanded in 0.2.0 / migration 0002; code stopped using it in 0.2.0)\nalter table app.thing drop column label;',
    );
    expect(r.kind).toBe('contract');
    expect(r.marker?.type).toBe('contract');
    expect(r.problems).toEqual([]);
  });

  it.each([
    ['-- contract: drop note', /names no expand migration[\s\S]*names no release/],
    [
      '-- contract: drop note (migration 0999; code stopped using it in 0.2.0)',
      /migration 0999, which does not exist/,
    ],
    [
      '-- contract: drop note (migration 0002; code stopped using it in 0.3.0)',
      /release 0.3.0 .* is not tagged/,
    ],
    [
      '-- contract: drop note (migration 0002; code stopped using it in 0.1.0)',
      /release 0.1.0 did not contain migration 0002/,
    ],
    [
      '-- contract: drop note (expanded in 0.2.0 / migration 0001; code stopped using it in 0.1.0)',
      /"expanded in 0.2.0" is later/,
    ],
  ])('rejects %s', (marker, problem) => {
    const r = one(`${marker}\nalter table app.thing drop column note;`);
    expect(r.problems.join('\n')).toMatch(problem);
  });

  it('cannot check a contract marker without the release tags, and says how to get them', () => {
    const files = [
      { id: '0001', file: '0001_base.sql', sql: BASE },
      {
        id: '0300',
        file: '0300_x.sql',
        sql: '-- contract: drop note (migration 0001; code stopped using it in 0.1.0)\nalter table app.thing drop column note;',
      },
    ];
    const [, m] = classifyAll(files, { enforcedAfter: 260, releases: () => null });
    expect(m!.results[0]!.problems.join()).toMatch(/git fetch --tags/);
  });

  it('a migration is not later than the release it would be checked against', () => {
    expect(
      checkContractMarker(
        'x (migration 0001; code stopped using it in 0.1.0)',
        '0001',
        ['0001'],
        RELEASES,
      ).join(),
    ).toMatch(/not earlier than 0001/);
    expect(
      checkContractMarker(
        'x (migration 0001; code stopped using it in 0.2.0)',
        '0002',
        ['0001', '0002'],
        RELEASES,
      ).join(),
    ).toMatch(/itself is in release 0.2.0/);
  });

  it('accepts `-- compatible:` with a reason on an unknown or contract statement, and refuses an empty one', () => {
    expect(
      one(
        '-- compatible: only grants the new role, nothing the previous release uses changes\ndo $$ begin perform 1; end $$;',
      ).problems,
    ).toEqual([]);
    expect(
      one(
        '-- compatible: integer to bigint widens; the table holds a few rows\nalter table app.thing alter column size type bigint;',
      ).problems,
    ).toEqual([]);
    expect(one('-- compatible: ok\ndo $$ begin perform 1; end $$;').problems.join()).toMatch(
      /needs a reason/,
    );
  });

  it('a contract marker on an expand statement is a warning, not an error', () => {
    const r = one(
      '-- contract: x (migration 0002; code stopped using it in 0.2.0)\nalter table app.thing add column y text;',
    );
    expect(r.problems).toEqual([]);
    expect(r.warnings.join()).toMatch(/remove the marker/);
  });

  it('fails CONCURRENTLY inside a transactional migration', () => {
    expect(
      one('create index concurrently thing_size_idx on app.thing (size);').problems.join(),
    ).toMatch(/migrate:no-transaction/);
    expect(one('drop index concurrently app.thing_note_idx;').problems.join()).toMatch(
      /migrate:no-transaction/,
    );
  });

  it('fails a table rewrite of an existing table (volatile default, stored generated column)', () => {
    expect(
      one(
        'alter table app.thing add column token uuid not null default gen_random_uuid();',
      ).problems.join(),
    ).toMatch(/rewrites every row/);
    expect(
      one(
        'alter table app.thing add column name_key text generated always as (lower(name)) stored;',
      ).problems.join(),
    ).toMatch(/rewrites every row/);
    expect(
      one(
        '-- compatible: the table holds one row per organisation\nalter table app.thing add column token uuid not null default gen_random_uuid();',
      ).problems,
    ).toEqual([]);
    // on a new table it is not a rewrite
    expect(
      run(
        'create table app.n (id uuid);\nalter table app.n add column token uuid not null default gen_random_uuid();',
      ).flatMap((r) => r.problems),
    ).toEqual([]);
  });

  it('names multi-column checks like Postgres (<table>_check), so a replaced single-column check is found', () => {
    const results = run(
      "create table app.s (id uuid, resolution text check (resolution in ('a','b')), done_at timestamptz, check ((resolution is null) = (done_at is null)));\n",
    );
    expect(results[0]!.kind).toBe('expand');
    const after = classifyAll(
      [
        {
          id: '0001',
          file: '0001_a.sql',
          sql: "create table app.s (id uuid, resolution text check (resolution in ('a','b')), done_at timestamptz, check ((resolution is null) = (done_at is null)));",
        },
        {
          id: '0300',
          file: '0300_b.sql',
          sql: "alter table app.s drop constraint s_resolution_check;\nalter table app.s add constraint s_resolution_check check (resolution in ('a','c','b'));",
        },
      ],
      { enforcedAfter: 260, releases: () => RELEASES },
    );
    expect(after[1]!.results[1]!.reason).toMatch(/widens check s_resolution_check/);
  });

  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.3.6', '0.3.6')).toBe(0);
  });
});

describe('migration classifier: the shipped migrations', () => {
  const report = classifyAll(loadMigrationFiles(DEFAULT_MIGRATIONS_DIR), { releases: () => null });

  it('enforces every migration after the baseline, and none of them has a problem', () => {
    for (const m of report) expect(m.enforced).toBe(Number(m.id) > ENFORCED_AFTER);
    const problems = report
      .filter((m) => m.enforced)
      .flatMap((m) => m.results.flatMap((r) => r.problems.map((p) => `${m.file}:${r.line} ${p}`)));
    expect(problems).toEqual([]);
  });

  it('parses every statement of 0001..0260 (nothing "could not be parsed")', () => {
    const failed = report.flatMap((m) =>
      m.results
        .filter((r) => /could not be parsed/.test(r.reason))
        .map((r) => `${m.file}:${r.line} ${r.reason}`),
    );
    expect(failed).toEqual([]);
  });

  it('finds the known contract step of 0.4.0: 0240 takes the sign-in tables away from app_user (AUDIT B.61)', () => {
    const m0240 = report.find((m) => m.id === '0240')!;
    expect(
      m0240.results.some(
        (r) =>
          r.kind === 'contract' && /revokes/.test(r.reason) && /identity.credential/.test(r.text),
      ),
    ).toBe(true);
  });
});
