#!/usr/bin/env node
// Expand/contract migration classifier (M4-REL-03, ED-64). During a rolling deploy the PREVIOUS release keeps
// running against the NEW schema for a while, so every migration must be backwards compatible with it (expand).
// Steps that break the previous release (contract) ship only in a later release, after the code stopped using the
// old shape, and must say so in a structured comment that this script verifies.
//
//   node apps/api/scripts/migration-classifier.mjs           # CI: check every migration numbered after 0260
//   node apps/api/scripts/migration-classifier.mjs --all     # report on every migration (0001..), never fails on old ones
//   node apps/api/scripts/migration-classifier.mjs --json    # the same as JSON
//   node apps/api/scripts/migration-classifier.mjs --verbose # every statement, not only the ones that need attention
//   node apps/api/scripts/migration-classifier.mjs --dir <migrations dir>
//
// How it works: the SQL of EVERY migration is split into statements (comments, quoted strings, quoted identifiers
// and dollar-quoted bodies are understood) and replayed in order into a small schema model (tables and their
// columns, constraints with their IN-lists, indexes, functions, triggers, policies, views). Each statement is then
// classified against what existed BEFORE its migration:
//   expand    backwards compatible: new objects, nullable columns, columns with a constant default, relaxing
//             constraints, CREATE OR REPLACE of a function with the same arguments, grants, comments
//   contract  breaks the previous release: dropping or renaming anything it uses, NOT NULL or a new constraint on
//             existing columns, a narrower check (IN-list), a type change, dropping a default, revoking a privilege,
//             a restrictive policy, TRUNCATE
//   data      changes rows, not the schema (INSERT, UPDATE, DELETE, a function call)
//   unknown   the classifier cannot tell (DO blocks, ALTER POLICY, anything it does not recognise)
// Objects created in the same migration are new: nothing of the previous release uses them, so changing them there
// is always an expand.
//
// Markers (a comment directly above the statement; full rules in docs/engineering/developer-guide.md, "Writing
// migrations: expand and contract"):
//   -- contract: <what> (expanded in 0.x.y / migration NNNN; code stopped using it in 0.x.z)
//        accepted only when migration NNNN exists and is earlier, release tag v0.x.z exists and already contained
//        migration NNNN (so the contract ships at least one release after the code stopped using the old shape),
//        and the optional "expanded in 0.x.y" is a release no later than 0.x.z that contained NNNN.
//   -- compatible: <reason>
//        a reviewed statement the classifier cannot prove compatible (unknown, a widening type change, a table
//        rewrite on a table known to be small). The reason is printed in CI and read in review.
//
// Exit code: 0 clean, 1 problems in a migration after the baseline, 2 the script could not run. Node >= 22, no
// dependencies. Tests: apps/api/src/db/migration-classifier.test.ts.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Migrations up to this number were written before the classifier and reported once (AUDIT B.61); later ones are enforced. */
export const ENFORCED_AFTER = 260;

const FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.sql$/;
const NO_TX_MARKER = /^\s*--\s*migrate:no-transaction\b/;
/** Functions whose value differs per row: as a column default on an existing table they rewrite the whole table. */
const VOLATILE_DEFAULTS =
  /\b(random|gen_random_uuid|uuid_generate_v[14]|uuidv[47]|clock_timestamp|timeofday|nextval|txid_current|statement_timestamp)\s*\(/;

// ------------------------------------------------------------------------------------------------ lexer

/**
 * Splits SQL into statements. Each statement has its tokens, a lower-cased "skeleton" (tokens joined by single
 * spaces, `app.asset` kept together, strings verbatim, dollar-quoted bodies as `$N$`), the bodies, the comments
 * directly above it and its first line number.
 * @param {string} sql
 */
export function splitStatements(sql) {
  /** @type {Array<{t: string, v: string, line: number}>} */
  const tokens = [];
  let i = 0;
  let line = 1;
  const n = sql.length;
  const isIdStart = (/** @type {string} */ c) => /[A-Za-z_\u0080-￿]/.test(c);
  const isId = (/** @type {string} */ c) => /[A-Za-z0-9_$\u0080-￿]/.test(c);
  const count = (/** @type {string} */ s) => {
    for (const ch of s) if (ch === '\n') line++;
  };
  while (i < n) {
    const c = sql[i];
    const startLine = line;
    if (c === '\n') {
      line++;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else if (c === '-' && sql[i + 1] === '-') {
      let j = sql.indexOf('\n', i);
      if (j === -1) j = n;
      tokens.push({ t: 'comment', v: sql.slice(i + 2, j).trim(), line: startLine });
      i = j;
    } else if (c === '/' && sql[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') {
          depth++;
          j += 2;
        } else if (sql[j] === '*' && sql[j + 1] === '/') {
          depth--;
          j += 2;
        } else j++;
      }
      if (depth > 0) throw new Error(`line ${startLine}: unterminated block comment`);
      const body = sql.slice(i + 2, j - 2);
      count(body);
      tokens.push({ t: 'comment', v: body.trim(), line: startLine });
      i = j;
    } else if (c === "'") {
      // E'..' escape strings: the previous token is the word `e` written right before the quote.
      const prev = tokens[tokens.length - 1];
      const escapes =
        prev && prev.t === 'word' && prev.v === 'e' && sql[i - 1]?.toLowerCase() === 'e';
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new Error(`line ${startLine}: unterminated string`);
        if (escapes && sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      const raw = sql.slice(i, j + 1);
      count(raw);
      if (escapes) tokens.pop();
      tokens.push({ t: 'str', v: raw, line: startLine });
      i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new Error(`line ${startLine}: unterminated quoted identifier`);
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      tokens.push({ t: 'word', v: sql.slice(i + 1, j).replace(/""/g, '"'), line: startLine });
      i = j + 1;
    } else if (
      c === '$' &&
      !isId(sql[i - 1] ?? ' ') &&
      /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(sql.slice(i, i + 64))
    ) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64))[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end === -1)
        throw new Error(`line ${startLine}: unterminated dollar-quoted string ${tag}`);
      const body = sql.slice(i + tag.length, end);
      count(body);
      tokens.push({ t: 'dollar', v: body, line: startLine });
      i = end + tag.length;
    } else if (isIdStart(c)) {
      let j = i + 1;
      while (j < n && isId(sql[j])) j++;
      tokens.push({ t: 'word', v: sql.slice(i, j).toLowerCase(), line: startLine });
      i = j;
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9.eE]/.test(sql[j])) j++;
      tokens.push({ t: 'num', v: sql.slice(i, j), line: startLine });
      i = j;
    } else if (c === ':' && sql[i + 1] === ':') {
      tokens.push({ t: 'op', v: '::', line: startLine });
      i += 2;
    } else if (c === ';') {
      tokens.push({ t: 'semi', v: ';', line: startLine });
      i++;
    } else {
      tokens.push({ t: 'op', v: c, line: startLine });
      i++;
    }
  }

  /** @type {Statement[]} */
  const statements = [];
  /** @type {string[]} */
  let comments = [];
  /** @type {typeof tokens} */
  let current = [];
  const flush = () => {
    if (current.length) statements.push(makeStatement(current, comments));
    current = [];
    comments = [];
  };
  for (const tok of tokens) {
    if (tok.t === 'comment') {
      if (!current.length) comments.push(tok.v);
      continue;
    }
    if (tok.t === 'semi') {
      flush();
      continue;
    }
    current.push(tok);
  }
  flush();
  return statements;
}

/**
 * @typedef {{ t: string, v: string, line: number }} Token
 * @typedef {{ line: number, tokens: Token[], sk: string, bodies: string[], comments: string[], text: string }} Statement
 */

/** @param {Token[]} tokens @param {string[]} comments @returns {Statement} */
function makeStatement(tokens, comments) {
  const bodies = [];
  const parts = [];
  for (const t of tokens) {
    if (t.t === 'dollar') {
      parts.push(`$${bodies.length}$`);
      bodies.push(t.v);
    } else parts.push(t.v);
  }
  const sk = parts.join(' ').replace(/ \. /g, '.');
  return {
    line: tokens[0].line,
    tokens,
    sk,
    bodies,
    comments,
    text: sk.length > 160 ? `${sk.slice(0, 157)}...` : sk,
  };
}

// ------------------------------------------------------------------------------------------------ helpers

/** Splits a token list at top-level commas. @param {Token[]} toks */
function splitTopLevel(toks) {
  /** @type {Token[][]} */
  const out = [[]];
  let depth = 0;
  for (const t of toks) {
    if (t.t === 'op' && (t.v === '(' || t.v === '[')) depth++;
    if (t.t === 'op' && (t.v === ')' || t.v === ']')) depth--;
    if (depth === 0 && t.t === 'op' && t.v === ',') out.push([]);
    else out[out.length - 1].push(t);
  }
  return out.filter((p) => p.length);
}

/** Index of the token closing the parenthesis opened at `open`. @param {Token[]} toks @param {number} open */
function closeParen(toks, open) {
  let depth = 0;
  for (let k = open; k < toks.length; k++) {
    if (toks[k].t === 'op' && toks[k].v === '(') depth++;
    if (toks[k].t === 'op' && toks[k].v === ')' && --depth === 0) return k;
  }
  return toks.length - 1;
}

/** Reads a possibly qualified name starting at token k. @param {Token[]} toks @param {number} k */
function readName(toks, k) {
  let name = toks[k]?.v ?? '';
  let j = k + 1;
  while (toks[j]?.t === 'op' && toks[j].v === '.' && toks[j + 1]) {
    name += `.${toks[j + 1].v}`;
    j += 2;
  }
  return { name, next: j };
}

/** @param {string} name @param {string} [schema] */
function qualify(name, schema = 'public') {
  return name.includes('.') ? name : `${schema}.${name}`;
}

/** @param {Token[]} toks */
const sk = (toks) =>
  toks
    .map((t) => (t.t === 'dollar' ? '$$' : t.v))
    .join(' ')
    .replace(/ \. /g, '.');

/** The values of the first `<column> in ('a', 'b')` in an expression. @param {Token[]} toks */
function inList(toks) {
  for (let k = 0; k + 2 < toks.length; k++) {
    if (toks[k].t === 'word' && toks[k + 1].v === 'in' && toks[k + 2].v === '(') {
      const close = closeParen(toks, k + 2);
      const inner = toks.slice(k + 3, close);
      if (inner.length && inner.every((t) => t.t === 'str' || (t.t === 'op' && t.v === ','))) {
        return { column: toks[k].v, values: inner.filter((t) => t.t === 'str').map((t) => t.v) };
      }
    }
  }
  return null;
}

/** Normalises a function argument list to its input types (`(p_x text, p_y int default 1)` -> `text,integer`). */
function argSignature(/** @type {Token[]} */ toks) {
  const TYPE_FIRST = new Set([
    'double',
    'character',
    'timestamp',
    'time',
    'bit',
    'interval',
    'national',
  ]);
  const ALIAS = {
    int: 'integer',
    int4: 'integer',
    int8: 'bigint',
    int2: 'smallint',
    bool: 'boolean',
    varchar: 'character varying',
    timestamptz: 'timestamp with time zone',
    float8: 'double precision',
    decimal: 'numeric',
  };
  return splitTopLevel(toks)
    .map((arg) => {
      let a = arg;
      const mode = a[0]?.v;
      if (mode === 'out') return null;
      if (['in', 'inout', 'variadic'].includes(mode)) a = a.slice(1);
      const cut = a.findIndex((t) => t.v === 'default' || (t.t === 'op' && t.v === '='));
      if (cut !== -1) a = a.slice(0, cut);
      if (a.length > 1 && a[0].t === 'word' && !TYPE_FIRST.has(a[0].v) && a[1].t === 'word')
        a = a.slice(1);
      const type = sk(a).replace(/ \( /g, '(').replace(/ \)/g, ')');
      return ALIAS[/** @type {keyof typeof ALIAS} */ (type)] ?? type;
    })
    .filter((x) => x !== null)
    .join(',');
}

// ------------------------------------------------------------------------------------------------ schema model

/**
 * @typedef {{ kind: string, columns: string[], inList: {column: string, values: string[]} | null, def: string }} Constraint
 * @typedef {{ notNull: boolean, hasDefault: boolean, createdIn: string }} Column
 * @typedef {{ createdIn: string, columns: Map<string, Column>, constraints: Map<string, Constraint>, partitioned: boolean }} Table
 * @typedef {{ table: string, unique: boolean, keys: string, columns: string[], createdIn: string }} Index
 */

export function emptyModel() {
  return {
    /** @type {Map<string, Table>} */ tables: new Map(),
    /** @type {Map<string, Index>} */ indexes: new Map(),
    /** @type {Map<string, string>} name(args) -> created in */ functions: new Map(),
    /** @type {Map<string, string>} */ views: new Map(),
    /** @type {Map<string, string>} table:name */ triggers: new Map(),
    /** @type {Map<string, string>} table:name */ policies: new Map(),
    /** @type {Map<string, string>} types, sequences, schemas, extensions, roles */ other:
      new Map(),
  };
}

/** @typedef {ReturnType<typeof emptyModel>} Model */

/**
 * Parses table elements (CREATE TABLE body or the create_tenant_table helper's body) into the model.
 * @param {Table} table @param {string} tname @param {Token[]} toks @param {string} mig
 */
function addTableElements(table, tname, toks, mig) {
  const short = tname.split('.').pop();
  for (const el of splitTopLevel(toks)) {
    const first = el[0].v;
    if (['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude'].includes(first)) {
      addTableConstraint(table, short ?? tname, el);
    } else if (first === 'like') {
      continue;
    } else {
      const col = el[0].v;
      const rest = sk(el.slice(1));
      table.columns.set(col, {
        notNull: /\bnot null\b|\bprimary key\b/.test(rest),
        hasDefault: /\bdefault\b|\bgenerated\b/.test(rest),
        createdIn: mig,
      });
      const ci = el.findIndex((t) => t.v === 'check');
      if (ci !== -1 && el[ci + 1]?.v === '(') {
        const expr = el.slice(ci + 2, closeParen(el, ci + 1));
        table.constraints.set(`${short}_${col}_check`, {
          kind: 'check',
          columns: [col],
          inList: inList(expr),
          def: sk(expr),
        });
      }
      if (/\bunique\b/.test(rest))
        table.constraints.set(`${short}_${col}_key`, {
          kind: 'unique',
          columns: [col],
          inList: null,
          def: col,
        });
      if (/\breferences\b/.test(rest))
        table.constraints.set(`${short}_${col}_fkey`, {
          kind: 'fk',
          columns: [col],
          inList: null,
          def: rest,
        });
    }
  }
}

/**
 * Parses a table constraint (`constraint x check (...)`, `unique (...)`, ...); returns its name and definition.
 * @param {Table | null} table @param {string} short @param {Token[]} el
 */
function addTableConstraint(table, short, el) {
  let k = 0;
  let name = null;
  if (el[0].v === 'constraint') {
    name = el[1].v;
    k = 2;
  }
  const kindWord = el[k]?.v;
  const kind =
    kindWord === 'primary' ? 'primary' : kindWord === 'foreign' ? 'fk' : (kindWord ?? 'unknown');
  const open = el.findIndex((t, idx) => idx > k && t.v === '(');
  const inner = open === -1 ? [] : el.slice(open + 1, closeParen(el, open));
  const known = table ? [...table.columns.keys()] : [];
  const columns =
    kind === 'check'
      ? [...new Set(inner.filter((t) => t.t === 'word' && known.includes(t.v)).map((t) => t.v))]
      : inner.filter((t) => t.t === 'word').map((t) => t.v);
  if (!name) {
    // Postgres: `<table>_<column>_check` when the check reads exactly one column, `<table>_check` (then 1, 2, ...)
    // otherwise; `<table>_<columns>_fkey` / `_key` / `<table>_pkey`.
    let multi = `${short}_check`;
    for (let k = 1; table?.constraints.has(multi); k++) multi = `${short}_check${k}`;
    name =
      kind === 'check'
        ? columns.length === 1
          ? `${short}_${columns[0]}_check`
          : multi
        : kind === 'primary'
          ? `${short}_pkey`
          : kind === 'fk'
            ? `${short}_${columns.join('_')}_fkey`
            : `${short}_${columns.join('_')}_key`;
  }
  /** @type {Constraint} */
  const c = {
    kind,
    columns,
    inList: kind === 'check' ? inList(inner) : null,
    def: sk(el.slice(k)),
  };
  if (table) table.constraints.set(name, c);
  return { name, c };
}

// ------------------------------------------------------------------------------------------------ classification

/**
 * @typedef {'expand' | 'contract' | 'data' | 'unknown'} Kind
 * @typedef {{ kind: Kind, reason: string, warnings: string[], rewrite?: boolean }} Verdict
 * @typedef {{ migration: string, line: number, text: string, kind: Kind, reason: string, warnings: string[],
 *             marker: null | { type: 'contract' | 'compatible', text: string }, problems: string[] }} Result
 */

/** @returns {Verdict} */
const v = (
  /** @type {Kind} */ kind,
  /** @type {string} */ reason,
  /** @type {string[]} */ warnings = [],
) => ({
  kind,
  reason,
  warnings,
});

/**
 * Classifies the statements of one migration against the model (which it then updates).
 * @param {{ id: string, sql: string }} migration @param {Model} model
 */
export function classifyMigration(migration, model) {
  const mig = migration.id;
  const transactional = !NO_TX_MARKER.test(migration.sql);
  const statements = splitStatements(migration.sql);
  const isNew = (/** @type {string | undefined} */ createdIn) => createdIn === mig;
  const tableIsNew = (/** @type {string} */ t) => isNew(model.tables.get(t)?.createdIn);

  // Look-ahead: what this migration creates again (a drop followed by a re-create is a replacement).
  const later = statements.map((s) => s.sk);
  const recreated = (/** @type {number} */ from, /** @type {RegExp} */ re) =>
    later.slice(from + 1).some((s) => re.test(s));
  const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** Dropped in this migration, by name: used when the same name is added again. @type {Map<string, {table: string, c: Constraint}>} */
  const droppedConstraints = new Map();
  /** @type {Map<string, Index>} */
  const droppedIndexes = new Map();

  /** @type {Result[]} */
  const results = [];
  statements.forEach((st, idx) => {
    let verdict;
    try {
      verdict = classify(st, idx);
    } catch (err) {
      verdict = v('unknown', `could not be parsed (${/** @type {Error} */ (err).message})`);
    }
    if (!transactional && /^(create|alter|drop)\b/.test(st.sk) && !/\bconcurrently\b/.test(st.sk)) {
      verdict.warnings.push(
        'runs outside a transaction (`-- migrate:no-transaction`): a failure half-way leaves the earlier statements applied',
      );
    }
    results.push({
      migration: mig,
      line: st.line,
      text: st.text,
      kind: verdict.kind,
      reason: verdict.reason,
      warnings: verdict.warnings,
      marker: readMarker(st.comments),
      problems: verdict.rewrite ? ['rewrite'] : [],
    });
  });
  return results;

  /** @param {Statement} st @param {number} idx @returns {Verdict} */
  function classify(st, idx) {
    const s = st.sk;
    const toks = st.tokens;

    // ---- CREATE TABLE
    let m =
      /^create (?:(?:global |local )?(?:temporary |temp |unlogged ))?table (?:if not exists )?/.exec(
        s,
      );
    if (m) {
      const at = toks.findIndex(
        (t, k) =>
          k > 1 &&
          t.v !== 'if' &&
          t.v !== 'not' &&
          t.v !== 'exists' &&
          t.v !== 'table' &&
          t.v !== 'unlogged' &&
          t.v !== 'temporary' &&
          t.v !== 'temp',
      );
      const { name, next } = readName(toks, at);
      const tname = qualify(name);
      /** @type {Table} */
      const table = {
        createdIn: mig,
        columns: new Map(),
        constraints: new Map(),
        partitioned: / partition by /.test(s),
      };
      if (toks[next]?.v === 'partition' && toks[next + 1]?.v === 'of') {
        const parent = model.tables.get(qualify(readName(toks, next + 2).name));
        if (parent)
          for (const [c, col] of parent.columns) table.columns.set(c, { ...col, createdIn: mig });
        model.tables.set(tname, table);
        return v('expand', `new partition ${tname}`);
      }
      if (toks[next]?.v === 'as') {
        model.tables.set(tname, table);
        return v('expand', `new table ${tname} (from a query)`);
      }
      if (toks[next]?.v === '(')
        addTableElements(table, tname, toks.slice(next + 1, closeParen(toks, next)), mig);
      model.tables.set(tname, table);
      return v('expand', `new table ${tname}`);
    }

    // ---- the tenant-table helpers (0002): app.create_tenant_table('name', $body$ ... $body$, grants, company)
    m = /^select app.create_tenant_table \( '([a-z0-9_]+)'/.exec(s);
    if (m) {
      const tname = `app.${m[1]}`;
      /** @type {Table} */
      const table = {
        createdIn: mig,
        columns: new Map(),
        constraints: new Map(),
        partitioned: false,
      };
      for (const c of [
        'id',
        'tenant_id',
        'created_at',
        'updated_at',
        'created_by',
        'updated_by',
        'archived_at',
        'version',
      ]) {
        table.columns.set(c, {
          notNull: !/_by$|archived_at/.test(c),
          hasDefault: /_at$|version/.test(c),
          createdIn: mig,
        });
      }
      if (/ , (?:true|'t') \)$/.test(s))
        table.columns.set('company_id', { notNull: true, hasDefault: true, createdIn: mig });
      const bodyTok = toks.find((t, k) => k > 5 && (t.t === 'dollar' || t.t === 'str'));
      if (bodyTok) {
        const body =
          bodyTok.t === 'dollar' ? bodyTok.v : bodyTok.v.slice(1, -1).replace(/''/g, "'");
        const inner = splitStatements(body)[0];
        if (inner) addTableElements(table, tname, inner.tokens, mig);
      }
      model.tables.set(tname, table);
      return v(
        'expand',
        `new tenant table ${tname} (app.create_tenant_table: FORCE RLS, policy, grants)`,
      );
    }
    m = /^select app.apply_tenant_conventions \( '([a-z0-9_.]+)'/.exec(s);
    if (m) {
      const t = qualify(m[1]);
      return v(
        'expand',
        tableIsNew(t)
          ? `tenant conventions on the new table ${t}`
          : `tenant conventions (RLS, FORCE, policy, grants) on ${t}`,
      );
    }
    if (/^select app.ensure_partitions \(/.test(s))
      return v('expand', 'creates the monthly partitions ahead');
    if (/^select (?:pg_catalog.)?set_config \(/.test(s)) return v('expand', 'session setting');
    if (/^(?:select|with|insert|update|delete|merge|copy|refresh materialized view)\b/.test(s)) {
      const target = /^(?:update|delete from|insert into|truncate) (?:only )?([a-z0-9_.]+)/.exec(
        s,
      )?.[1];
      const w = [];
      if (/^(?:update|delete)\b/.test(s) && target && !tableIsNew(qualify(target))) {
        w.push(
          'backfill in the migration transaction: rows stay locked until it commits; for a big table use a worker job per tenant (architecture 8.5), and remember that FORCE RLS shows the owner 0 rows without a tenant context',
        );
      }
      return v(
        'data',
        /^select\b/.test(s)
          ? 'runs a query or a function'
          : `changes rows${target ? ` of ${target}` : ''}`,
        w,
      );
    }

    // ---- ALTER TABLE
    m = /^alter table (?:if exists )?(?:only )?/.exec(s);
    if (m) {
      const at = toks.findIndex((t, k) => k > 1 && !['if', 'exists', 'only'].includes(t.v));
      const { name, next } = readName(toks, at);
      return alterTable(qualify(name), toks.slice(next), idx);
    }

    // ---- indexes
    m =
      /^create (unique )?index (concurrently )?(?:if not exists )?(?:([a-z0-9_]+) )?on (?:only )?([a-z0-9_.]+)/.exec(
        s,
      );
    if (m) {
      const unique = Boolean(m[1]);
      const concurrently = Boolean(m[2]);
      const table = qualify(m[4]);
      const iname = `${table.split('.')[0]}.${m[3] ?? `${table.split('.')[1]}_idx`}`;
      const open = toks.findIndex((t, k) => t.v === '(' && k > toks.findIndex((x) => x.v === 'on'));
      const keyToks = open === -1 ? [] : toks.slice(open + 1, closeParen(toks, open));
      const t = model.tables.get(table);
      const columns = [
        ...new Set(keyToks.filter((x) => x.t === 'word' && t?.columns.has(x.v)).map((x) => x.v)),
      ];
      const keys = sk(toks.slice(open));
      model.indexes.set(iname, { table, unique, keys, columns, createdIn: mig });
      const w = [];
      if (concurrently && transactional) {
        return {
          ...v('unknown', 'CREATE INDEX CONCURRENTLY cannot run inside a transaction'),
          warnings: [],
          rewrite: false,
          concurrentInTx: true,
        };
      }
      if (!t || isNew(t.createdIn))
        return v('expand', `new index ${iname} on the new table ${table}`);
      if (!concurrently) {
        w.push(
          `builds without CONCURRENTLY: writes to ${table} wait until the index is built (fine for small tables; for a big one put CREATE INDEX CONCURRENTLY in its own \`-- migrate:no-transaction\` migration${t.partitioned ? '; a partitioned table needs the index per partition, then on the parent' : ''})`,
        );
      }
      if (!unique) return v('expand', `new index ${iname}`, w);
      const added = columns.filter((c) => isNew(t.columns.get(c)?.createdIn));
      if (columns.length && added.length === columns.length) {
        return v('expand', `new unique index ${iname} on columns added in this migration`, w);
      }
      if (added.some((c) => !t.columns.get(c)?.notNull && !t.columns.get(c)?.hasDefault)) {
        return v(
          'expand',
          `new unique index ${iname} including the new nullable column(s) ${added.join(', ')}: rows of the previous release have NULL there, and NULLs never conflict`,
          w,
        );
      }
      const replaced = [...droppedIndexes.values()].find(
        (d) => d.table === table && d.unique && d.keys === keys,
      );
      if (replaced) return v('expand', `re-creates unique index ${iname} with the same keys`, w);
      return v(
        'contract',
        `new unique index ${iname} on existing columns of ${table}: the previous release may write rows that violate it (and its ON CONFLICT targets must keep matching)`,
        w,
      );
    }
    m = /^drop index (concurrently )?(?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(s);
    if (m) {
      if (m[1] && transactional)
        return {
          ...v('unknown', 'DROP INDEX CONCURRENTLY cannot run inside a transaction'),
          concurrentInTx: true,
        };
      const names = m[2].split(' , ').map((x) => qualify(x.trim()));
      /** @type {Verdict} */
      let worst = v('expand', '');
      const reasons = [];
      for (const iname of names) {
        const ix = model.indexes.get(iname);
        model.indexes.delete(iname);
        if (ix) droppedIndexes.set(iname, ix);
        if (!ix) {
          worst = worst.kind === 'contract' ? worst : v('unknown', '');
          reasons.push(`drops index ${iname}, which the classifier does not know`);
        } else if (isNew(ix.createdIn)) {
          reasons.push(`drops index ${iname} created in this migration`);
        } else if (!ix.unique) {
          reasons.push(`drops non-unique index ${iname} (query plans only)`);
        } else if (
          recreated(
            idx,
            new RegExp(
              `^create unique index (?:concurrently )?(?:if not exists )?[a-z0-9_]+ on (?:only )?${esc(ix.table)} ${esc(ix.keys)}$`,
            ),
          )
        ) {
          reasons.push(`drops unique index ${iname}, re-created with the same keys below`);
        } else {
          worst = v('contract', '');
          reasons.push(
            `drops unique index ${iname}: the previous release's ON CONFLICT targets and duplicate handling rely on it`,
          );
        }
      }
      return { ...worst, reason: reasons.join('; ') };
    }
    if (/^alter index\b/.test(s)) {
      if (/ rename to /.test(s))
        return v(
          'contract',
          'renames an index (a unique index name is the constraint name the previous release maps errors from)',
        );
      return v('expand', 'changes index settings');
    }

    // ---- functions, procedures
    m = /^create (or replace )?(function|procedure) ([a-z0-9_.]+) \(/.exec(s);
    if (m) {
      const open = toks.findIndex((t) => t.v === '(');
      const sig = `${qualify(m[3])}(${argSignature(toks.slice(open + 1, closeParen(toks, open)))})`;
      const existed = model.functions.get(sig);
      if (!existed || isNew(existed)) {
        model.functions.set(sig, existed ?? mig);
        return v('expand', `new ${m[2]} ${sig}`);
      }
      return v(
        'expand',
        `replaces the body of ${sig} (same arguments; it must still do what the previous release expects)`,
      );
    }
    m = /^drop (function|procedure) (?:if exists )?([a-z0-9_.]+)(?: \(|$| cascade| restrict)/.exec(
      s,
    );
    if (m) {
      const open = toks.findIndex((t) => t.v === '(');
      const fname = qualify(m[2]);
      const sig =
        open === -1
          ? null
          : `${fname}(${argSignature(toks.slice(open + 1, closeParen(toks, open)))})`;
      const keys = sig
        ? [sig]
        : [...model.functions.keys()].filter((k) => k.startsWith(`${fname}(`));
      const created = keys.map((k) => model.functions.get(k));
      keys.forEach((k) => model.functions.delete(k));
      if (created.length && created.every((c) => isNew(c)))
        return v('expand', `drops ${sig ?? fname} created in this migration`);
      const again = later
        .slice(idx + 1)
        .find(
          (x) =>
            x.startsWith(`create function ${fname} (`) ||
            x.startsWith(`create or replace function ${fname} (`),
        );
      if (again && sig) {
        const st2 = statements[later.indexOf(again, idx + 1)];
        const o2 = st2.tokens.findIndex((t) => t.v === '(');
        if (
          `${fname}(${argSignature(st2.tokens.slice(o2 + 1, closeParen(st2.tokens, o2)))})` === sig
        ) {
          return v('expand', `drops ${sig} and re-creates it with the same arguments below`);
        }
      }
      return v('contract', `drops ${sig ?? fname}: the previous release may call it`);
    }
    if (/^alter (function|procedure)\b/.test(s)) {
      if (/ rename to | set schema /.test(s))
        return v('contract', 'renames or moves a function the previous release may call');
      return v('expand', 'changes function settings (owner, search_path, volatility)');
    }

    // ---- views
    m = /^create (or replace )?(?:materialized )?view (?:if not exists )?([a-z0-9_.]+)/.exec(s);
    if (m) {
      const name = qualify(m[2]);
      const existed = model.views.get(name);
      if (!existed) model.views.set(name, mig);
      return v(
        'expand',
        existed && !isNew(existed)
          ? `replaces view ${name} (Postgres only lets CREATE OR REPLACE add columns at the end)`
          : `new view ${name}`,
      );
    }
    m = /^drop (?:materialized )?view (?:if exists )?([a-z0-9_.]+)/.exec(s);
    if (m) {
      const name = qualify(m[1]);
      const created = model.views.get(name);
      model.views.delete(name);
      if (isNew(created)) return v('expand', `drops view ${name} created in this migration`);
      if (
        recreated(idx, new RegExp(`^create (?:or replace )?(?:materialized )?view ${esc(name)}\\b`))
      )
        return v(
          'unknown',
          `drops view ${name} and re-creates it below: say why its columns still suit the previous release`,
        );
      return v('contract', `drops view ${name}: the previous release may read it`);
    }
    if (/^alter (?:materialized )?view\b/.test(s)) {
      if (/ rename | set schema /.test(s))
        return v('contract', 'renames a view the previous release may read');
      return v('expand', 'changes view settings');
    }

    // ---- triggers
    m = /^create (or replace )?(?:constraint )?trigger ([a-z0-9_]+) .*? on ([a-z0-9_.]+)/.exec(s);
    if (m) {
      const table = qualify(m[3]);
      const key = `${table}:${m[2]}`;
      const existed = model.triggers.get(key);
      if (!existed) model.triggers.set(key, mig);
      if (tableIsNew(table) || !model.tables.has(table))
        return v('expand', `trigger ${m[2]} on ${table}`);
      return v(
        'expand',
        `${existed ? 'replaces' : 'new'} trigger ${m[2]} on ${table} (it must accept every write of the previous release)`,
      );
    }
    m = /^drop trigger (?:if exists )?([a-z0-9_]+) on ([a-z0-9_.]+)/.exec(s);
    if (m) {
      const table = qualify(m[2]);
      const key = `${table}:${m[1]}`;
      const created = model.triggers.get(key);
      model.triggers.delete(key);
      if (isNew(created) || tableIsNew(table))
        return v('expand', `drops trigger ${m[1]} created in this migration`);
      if (
        recreated(
          idx,
          new RegExp(
            `^create (?:or replace )?(?:constraint )?trigger ${esc(m[1])} .*? on ${esc(table)}\\b`,
          ),
        )
      ) {
        return v('expand', `drops trigger ${m[1]} on ${table} and re-creates it below`);
      }
      return v(
        'contract',
        `drops trigger ${m[1]} on ${table}: the previous release may rely on what it fills in or checks`,
      );
    }
    if (/^alter trigger\b/.test(s))
      return v(/ rename to /.test(s) ? 'expand' : 'unknown', 'changes a trigger');

    // ---- policies
    m = /^create policy ([a-z0-9_]+) on ([a-z0-9_.]+)/.exec(s);
    if (m) {
      const table = qualify(m[2]);
      model.policies.set(`${table}:${m[1]}`, mig);
      if (tableIsNew(table)) return v('expand', `policy ${m[1]} on the new table ${table}`);
      if (/ as restrictive /.test(s))
        return v(
          'contract',
          `restrictive policy ${m[1]} on ${table}: rows the previous release reads or writes may be refused`,
        );
      return v('expand', `permissive policy ${m[1]} on ${table} (only adds rows)`);
    }
    m = /^drop policy (?:if exists )?([a-z0-9_]+) on ([a-z0-9_.]+)/.exec(s);
    if (m) {
      const table = qualify(m[2]);
      const created = model.policies.get(`${table}:${m[1]}`);
      model.policies.delete(`${table}:${m[1]}`);
      if (isNew(created) || tableIsNew(table))
        return v('expand', `drops policy ${m[1]} created in this migration`);
      if (recreated(idx, new RegExp(`^create policy ${esc(m[1])} on ${esc(table)}\\b`))) {
        return v(
          'unknown',
          `replaces policy ${m[1]} on ${table}: say why the previous release still sees and writes what it needs`,
        );
      }
      return v(
        'contract',
        `drops policy ${m[1]} on ${table}: the previous release loses the rows it gave`,
      );
    }
    if (/^alter policy\b/.test(s))
      return v(
        'unknown',
        'changes a policy: say why the previous release still sees and writes what it needs',
      );

    // ---- privileges
    if (/^grant\b/.test(s)) return v('expand', 'grants a privilege');
    if (/^revoke\b/.test(s)) return revoke(s);
    if (/^alter default privileges\b/.test(s))
      return / revoke /.test(s)
        ? v('contract', 'revokes default privileges')
        : v('expand', 'default privileges');

    // ---- other objects
    m =
      /^create (schema|extension|type|domain|sequence|role|collation|aggregate|operator|cast|text search \w+) (?:if not exists )?([a-z0-9_.]+)?/.exec(
        s,
      );
    if (m) {
      if (m[2]) model.other.set(`${m[1]}:${m[2]}`, mig);
      return v('expand', `new ${m[1]}${m[2] ? ` ${m[2]}` : ''}`);
    }
    m =
      /^drop (schema|extension|type|domain|sequence|role|collation|aggregate|operator|cast|table|owned) (?:if exists )?([a-z0-9_.]+)?/.exec(
        s,
      );
    if (m) {
      if (m[1] === 'table') {
        const tname = qualify(m[2] ?? '');
        const created = model.tables.get(tname)?.createdIn;
        model.tables.delete(tname);
        return isNew(created)
          ? v('expand', `drops table ${tname} created in this migration`)
          : v('contract', `drops table ${tname}: the previous release may use it`);
      }
      const created = model.other.get(`${m[1]}:${m[2]}`);
      return isNew(created)
        ? v('expand', `drops ${m[1]} ${m[2]} created in this migration`)
        : v('contract', `drops ${m[1]}${m[2] ? ` ${m[2]}` : ''}`);
    }
    if (/^alter type\b/.test(s)) {
      if (/ add value /.test(s))
        return v('expand', 'adds an enum value (the previous release must tolerate reading it)', [
          'a new enum value cannot be used in the transaction that adds it',
        ]);
      return v('contract', 'renames or removes part of a type');
    }
    if (/^alter (?:sequence|schema|role|domain|extension)\b/.test(s)) {
      if (/ rename to /.test(s))
        return v('contract', 'renames an object the previous release may use');
      return v('unknown', 'alters a sequence, schema, role, domain or extension');
    }
    if (/^truncate\b/.test(s)) {
      const t = qualify(/^truncate (?:table )?(?:only )?([a-z0-9_.]+)/.exec(s)?.[1] ?? '');
      return tableIsNew(t)
        ? v('data', `empties the new table ${t}`)
        : v('contract', `empties ${t}: the previous release loses its rows`);
    }
    if (/^comment on\b/.test(s)) return v('expand', 'documentation');
    if (/^(?:set|reset)\b/.test(s)) return v('expand', 'session setting');
    if (/^(?:analyze|vacuum)\b/.test(s)) return v('expand', 'statistics');
    if (/^(?:lock|cluster|reindex)\b/.test(s))
      return v('expand', 'maintenance', ['takes a strong lock on the table for its whole run']);
    if (/^do\b/.test(s))
      return v(
        'unknown',
        'a DO block is opaque to the classifier: say what it does and why the previous release keeps working',
      );
    if (/^(?:begin|commit|rollback|start transaction|end)\b/.test(s)) {
      return v(
        'unknown',
        'transaction control inside a migration (the runner wraps each file in a transaction; use `-- migrate:no-transaction` instead)',
      );
    }
    return v('unknown', 'statement not recognised by the classifier');
  }

  /** @param {string} s @returns {Verdict} */
  function revoke(s) {
    const fromPublic = / from public$/.test(s);
    const onFn = /^revoke .*? on (?:function|procedure) ([a-z0-9_.]+)/.exec(s);
    if (onFn) {
      const fname = qualify(onFn[1]);
      const own = [...model.functions.entries()].filter(([k]) => k.startsWith(`${fname}(`));
      if (own.length && own.every(([, c]) => isNew(c)))
        return v('expand', `revokes on ${fname}, created in this migration`);
      const replaced = later.some(
        (x) =>
          x.startsWith(`create or replace function ${fname} (`) ||
          x.startsWith(`create function ${fname} (`),
      );
      if (fromPublic && replaced)
        return v(
          'expand',
          `revokes PUBLIC on ${fname}, (re)declared in this migration (the default grant Postgres gives every new function)`,
        );
      return v('contract', `revokes a privilege on ${fname}: the previous release may need it`);
    }
    const onSchemas = /^revoke .*? on schema ([a-z0-9_, ]+?) from /.exec(s);
    if (
      onSchemas &&
      onSchemas[1].split(' , ').every((x) => isNew(model.other.get(`schema:${x.trim()}`)))
    ) {
      return v('expand', 'revokes on schemas created in this migration');
    }
    const onTables = /^revoke .*? on (?:table )?([a-z0-9_., ]+?) from /.exec(s);
    if (
      onTables &&
      !/ on (?:schema|sequence|all|database|type|domain|language|large object) /.test(s)
    ) {
      const tables = onTables[1].split(' , ').map((x) => qualify(x.trim()));
      if (tables.every((t) => tableIsNew(t)))
        return v('expand', 'revokes on tables created in this migration');
    }
    return v('contract', 'revokes a privilege the previous release may use');
  }

  /** @param {string} tname @param {Token[]} rest @param {number} idx @returns {Verdict} */
  function alterTable(tname, rest, idx) {
    const table = model.tables.get(tname);
    const newTable = table ? isNew(table.createdIn) : false;
    const short = tname.split('.').pop() ?? tname;
    /** @type {Verdict[]} */
    const verdicts = [];
    for (const action of splitTopLevel(rest)) {
      const a = sk(action);
      verdicts.push(alterAction(action, a));
    }
    const order = ['contract', 'unknown', 'data', 'expand'];
    const worst = verdicts.reduce(
      (w, x) => (order.indexOf(x.kind) < order.indexOf(w.kind) ? x : w),
      verdicts[0] ?? v('unknown', 'empty ALTER TABLE'),
    );
    return {
      kind: worst.kind,
      reason: verdicts.map((x) => x.reason).join('; '),
      warnings: [...new Set(verdicts.flatMap((x) => x.warnings))],
      rewrite: verdicts.some((x) => x.rewrite),
    };

    /** @param {Token[]} action @param {string} a @returns {Verdict} */
    function alterAction(action, a) {
      const isNewCol = (/** @type {string} */ c) =>
        newTable || isNew(table?.columns.get(c)?.createdIn);
      const nullableNoDefault = (/** @type {string} */ c) => {
        const col = table?.columns.get(c);
        return Boolean(col && !col.notNull && !col.hasDefault);
      };
      let m = /^add (?:column )?(?:if not exists )?([a-z0-9_]+) (.*)$/.exec(a);
      if (m && !['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude'].includes(m[1])) {
        const col = m[1];
        const def = m[2];
        const notNull = /\bnot null\b|\bprimary key\b/.test(def);
        const hasDefault = /\bdefault\b/.test(def);
        const generated = /\bgenerated always as \(/.test(def);
        if (table) {
          const colToks = action.slice(action.findIndex((t) => t.v === col));
          addTableElements(table, tname, colToks, mig);
        }
        if (newTable) return v('expand', `column ${col} of the new table`);
        if (generated) {
          return { ...v('expand', `adds stored generated column ${col}`), rewrite: true };
        }
        if (notNull && !hasDefault)
          return v(
            'contract',
            `adds NOT NULL column ${col} without a default to ${tname}: the previous release's inserts do not set it`,
          );
        if (hasDefault && VOLATILE_DEFAULTS.test(def))
          return { ...v('expand', `adds column ${col} with a volatile default`), rewrite: true };
        const extra = [];
        if (/\bunique\b|\breferences\b|\bcheck\b/.test(def))
          extra.push('its constraint only concerns the new column');
        return v(
          'expand',
          `adds ${notNull ? 'NOT NULL column with a constant default' : 'nullable column'} ${col}${extra.length ? ` (${extra.join(', ')})` : ''}`,
        );
      }
      if (/^add (?:constraint|primary|unique|check|foreign|exclude)\b/.test(a)) {
        const { name, c } = addTableConstraint(table ?? null, short, action.slice(1));
        const notValid = /\bnot valid$/.test(a);
        const w = [];
        if (
          !newTable &&
          !notValid &&
          c.kind !== 'unique' &&
          c.kind !== 'primary' &&
          !c.columns.every(isNewCol)
        ) {
          w.push(
            `validates every existing row of ${tname} while holding its lock (for a big table: ADD ... NOT VALID, then VALIDATE CONSTRAINT in a later statement)`,
          );
        }
        if (newTable) return v('expand', `constraint ${name} on the new table`);
        const added = c.columns.filter(isNewCol);
        if (c.columns.length && added.length === c.columns.length)
          return v('expand', `constraint ${name} on columns added in this migration`);
        if (added.length && c.kind === 'fk' && added.some(nullableNoDefault)) {
          return v(
            'expand',
            `foreign key ${name} through the new column(s) ${added.join(', ')}: the previous release leaves them NULL, which a foreign key does not check`,
          );
        }
        if (
          added.length &&
          (c.kind === 'unique' || c.kind === 'primary') &&
          added.some(nullableNoDefault)
        ) {
          return v(
            'expand',
            `unique ${name} including the new nullable column(s) ${added.join(', ')}: rows of the previous release have NULL there, and NULLs never conflict`,
          );
        }
        const guard = /^check \( (?:\( )?(not )?([a-z0-9_]+)(?: is null)? or /.exec(c.def);
        if (
          c.kind === 'check' &&
          guard &&
          added.includes(guard[2]) &&
          (guard[1] ? table?.columns.get(guard[2])?.hasDefault : nullableNoDefault(guard[2]))
        ) {
          return v(
            'expand',
            `check ${name} starts with \`${guard[1] ?? ''}${guard[2]}${guard[1] ? '' : ' is null'} or\` on a new column, so the rows of the previous release pass it`,
            w,
          );
        }
        const dropped = droppedConstraints.get(`${tname}:${name}`);
        if (dropped && c.kind === 'check' && dropped.c.kind === 'check') {
          const before = dropped.c.inList;
          const after = c.inList;
          if (before && after && before.column === after.column) {
            const missing = before.values.filter((x) => !after.values.includes(x));
            if (!missing.length)
              return v(
                'expand',
                `widens check ${name} (${after.values.length - before.values.length} value(s) added, none removed)`,
                w,
              );
            return v(
              'contract',
              `narrows check ${name}: removes ${missing.join(', ')}, which the previous release may still write`,
              w,
            );
          }
          if (dropped.c.def === c.def) return v('expand', `re-creates check ${name} unchanged`, w);
          return v(
            'contract',
            `replaces check ${name} with another expression; the classifier cannot prove it accepts everything the old one did`,
            w,
          );
        }
        if (c.kind === 'fk')
          return v(
            'contract',
            `new foreign key ${name} on existing columns of ${tname}: the previous release may write rows that violate it`,
            w,
          );
        if (c.kind === 'check')
          return v(
            'contract',
            `new check ${name} on existing columns of ${tname}: the previous release may write rows that violate it`,
            w,
          );
        return v(
          'contract',
          `new ${c.kind} constraint ${name} on existing columns of ${tname}: the previous release may write rows that violate it`,
          w,
        );
      }
      m = /^drop constraint (?:if exists )?([a-z0-9_]+)/.exec(a);
      if (m) {
        const name = m[1];
        const c = table?.constraints.get(name) ?? {
          kind: /_check$/.test(name)
            ? 'check'
            : /_fkey$/.test(name)
              ? 'fk'
              : /_pkey$/.test(name)
                ? 'primary'
                : /_key$/.test(name)
                  ? 'unique'
                  : 'unknown',
          columns: [],
          inList: null,
          def: '',
        };
        table?.constraints.delete(name);
        droppedConstraints.set(`${tname}:${name}`, { table: tname, c });
        if (newTable) return v('expand', `drops constraint ${name} of the new table`);
        if (c.kind === 'check') return v('expand', `drops check ${name} (relaxes writes)`);
        if (c.kind === 'fk') return v('expand', `drops foreign key ${name} (relaxes writes)`);
        if (c.kind === 'unique' || c.kind === 'primary') {
          if (recreated(idx, new RegExp(`add constraint ${esc(name)} `)))
            return v('expand', `drops ${name}, re-added below`);
          return v(
            'contract',
            `drops ${c.kind} constraint ${name}: the previous release's ON CONFLICT targets and duplicate handling rely on it`,
          );
        }
        return v('unknown', `drops constraint ${name} of an unknown kind`);
      }
      m = /^drop (?:column )?(?:if exists )?([a-z0-9_]+)/.exec(a);
      if (m) {
        const col = m[1];
        const wasNew = isNewCol(col);
        table?.columns.delete(col);
        return wasNew
          ? v('expand', `drops column ${col} added in this migration`)
          : v(
              'contract',
              `drops column ${col} of ${tname}: the previous release reads or writes it`,
            );
      }
      m = /^alter (?:column )?([a-z0-9_]+) (.*)$/.exec(a);
      if (m) {
        const col = m[1];
        const what = m[2];
        if (isNewCol(col)) return v('expand', `changes column ${col} added in this migration`);
        if (/^(?:set data )?type /.test(what)) {
          return {
            ...v(
              'contract',
              `changes the type of ${tname}.${col}: the previous release reads and writes the old type (and the table is rewritten)`,
            ),
            rewrite: false,
          };
        }
        if (/^set not null/.test(what))
          return v(
            'contract',
            `makes ${tname}.${col} NOT NULL: the previous release may still write NULL`,
          );
        if (/^drop not null/.test(what)) {
          const col0 = table?.columns.get(col);
          if (col0) col0.notNull = false;
          return v(
            'expand',
            `lets ${tname}.${col} be NULL (the previous release must tolerate reading NULL there)`,
          );
        }
        if (/^set default /.test(what)) {
          if (table?.columns.get(col)) table.columns.get(col).hasDefault = true;
          return v('expand', `sets a default on ${tname}.${col}`);
        }
        if (/^drop default/.test(what))
          return v(
            'contract',
            `drops the default of ${tname}.${col}: inserts of the previous release that leave it out change meaning or fail`,
          );
        if (/^(?:set|reset) \(|^set (?:statistics|storage|compression)/.test(what))
          return v('expand', `column settings of ${tname}.${col}`);
        if (/^add generated .* as identity/.test(what))
          return v('expand', `identity on ${tname}.${col}`);
        if (/^drop (?:identity|expression)/.test(what))
          return v('contract', `drops the identity or generation of ${tname}.${col}`);
        return v('unknown', `alter column ${col}: ${what}`);
      }
      if (/^rename\b/.test(a)) {
        const col = /^rename (?:column )?([a-z0-9_]+) to ([a-z0-9_]+)$/.exec(a);
        if (col && col[1] !== 'constraint' && table?.columns.has(col[1])) {
          const c0 = /** @type {Column} */ (table.columns.get(col[1]));
          table.columns.delete(col[1]);
          table.columns.set(col[2], c0);
        }
        if (newTable) return v('expand', `renames in the new table ${tname}`);
        return v(
          'contract',
          `renames ${/^rename to /.test(a) ? 'the table' : 'a column or constraint of'} ${tname}: the previous release uses the old name`,
        );
      }
      if (/^set schema\b/.test(a)) return v('contract', `moves ${tname} to another schema`);
      if (/^(?:enable|force) row level security$/.test(a))
        return v(
          'expand',
          `${a} on ${tname} (the app always sets the tenant context; schema lint checks it)`,
        );
      if (/^(?:disable|no force) row level security$/.test(a))
        return v(
          'unknown',
          `${a} on ${tname}: weakens isolation (schema lint fails on tenant tables)`,
        );
      m = /^(enable|disable) (?:always |replica )?trigger ([a-z0-9_]+)$/.exec(a);
      if (m) {
        if (m[1] === 'disable') {
          if (
            recreated(
              idx,
              new RegExp(`^alter table (?:only )?${esc(tname)} enable trigger ${esc(m[2])}$`),
            )
          )
            return v('data', `turns trigger ${m[2]} off for a data step (on again below)`);
          return v('contract', `turns trigger ${m[2]} off: the previous release may rely on it`);
        }
        return v('expand', `turns trigger ${m[2]} on`);
      }
      if (/^owner to\b/.test(a)) return v('expand', `owner of ${tname}`);
      if (/^attach partition\b/.test(a)) return v('expand', `attaches a partition to ${tname}`);
      if (/^detach partition\b/.test(a))
        return v(
          'contract',
          `detaches a partition of ${tname}: its rows disappear for the previous release`,
        );
      if (/^validate constraint\b/.test(a))
        return v(
          'expand',
          'validates a NOT VALID constraint (reads the table, does not block writes)',
        );
      if (/^set \(|^reset \(/.test(a)) return v('expand', `storage settings of ${tname}`);
      if (/^replica identity\b|^cluster on\b|^set without cluster\b/.test(a))
        return v('expand', `table settings of ${tname}`);
      return v('unknown', `ALTER TABLE ${tname} ${a}`);
    }
  }
}

/** @param {string[]} comments */
function readMarker(comments) {
  for (const c of comments) {
    const m = /^(contract|compatible):\s*(.*)$/i.exec(c.trim());
    if (m)
      return {
        type: /** @type {'contract' | 'compatible'} */ (m[1].toLowerCase()),
        text: m[2].trim(),
      };
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ markers and problems

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
/** @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const x = SEMVER.exec(a)?.slice(1).map(Number) ?? [0, 0, 0];
  const y = SEMVER.exec(b)?.slice(1).map(Number) ?? [0, 0, 0];
  for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k] - y[k];
  return 0;
}

/**
 * Checks a `-- contract:` marker. `releases` maps a released version (`0.3.6`) to the migration numbers its tag
 * contained; null when the tags are not available.
 * @param {string} text @param {string} migration @param {string[]} allIds @param {Map<string, Set<string>> | null} releases
 * @returns {string[]} problems
 */
export function checkContractMarker(text, migration, allIds, releases) {
  const problems = [];
  const what = text.split('(')[0].trim();
  const mig = /\bmigration (\d{4})\b/.exec(text)?.[1];
  const stopped = /\bstopped using (?:it|them) in v?(\d+\.\d+\.\d+)\b/.exec(text)?.[1];
  const expanded = /\bexpanded in v?(\d+\.\d+\.\d+)\b/.exec(text)?.[1];
  const hint =
    'write `-- contract: <what> (expanded in 0.x.y / migration NNNN; code stopped using it in 0.x.z)`';
  if (!what) problems.push(`the contract marker does not say what it removes: ${hint}`);
  if (!mig)
    problems.push(`the contract marker names no expand migration ("migration NNNN"): ${hint}`);
  if (!stopped)
    problems.push(
      `the contract marker names no release that stopped using the old shape ("code stopped using it in 0.x.z"): ${hint}`,
    );
  if (mig) {
    if (!allIds.includes(mig))
      problems.push(`the contract marker names migration ${mig}, which does not exist`);
    else if (Number(mig) >= Number(migration))
      problems.push(
        `the contract marker names migration ${mig}, which is not earlier than ${migration}`,
      );
  }
  if (stopped || expanded) {
    if (!releases) {
      problems.push(
        'the release tags are not available to check the contract marker: fetch them (`git fetch --tags`) and run again',
      );
    } else {
      if (stopped && !releases.has(stopped)) {
        problems.push(
          `release ${stopped} (code stopped using the old shape) is not tagged: the contract ships only after that release is out; keep it for a later release`,
        );
      }
      if (stopped && mig && releases.has(stopped) && !releases.get(stopped)?.has(mig)) {
        problems.push(
          `release ${stopped} did not contain migration ${mig}: the expand must ship before (or with) the release that stopped using the old shape`,
        );
      }
      if (stopped && releases.get(stopped)?.has(migration)) {
        problems.push(
          `migration ${migration} itself is in release ${stopped}: a contract ships in a LATER release than the one that stopped using the old shape`,
        );
      }
      if (expanded) {
        if (!releases.has(expanded))
          problems.push(`release ${expanded} (expanded in) is not tagged`);
        else if (mig && !releases.get(expanded)?.has(mig))
          problems.push(`release ${expanded} did not contain migration ${mig}`);
        if (stopped && compareVersions(expanded, stopped) > 0)
          problems.push(`"expanded in ${expanded}" is later than "stopped using it in ${stopped}"`);
      }
    }
  }
  return problems;
}

const HOW_TO_SPLIT = [
  'Split it (docs/engineering/developer-guide.md, "Writing migrations: expand and contract"):',
  '  1. this release: expand only (add the new column, table or wider constraint; write both shapes; read the new one; backfill in a worker job);',
  '  2. ship that release; the code no longer reads or writes the old shape;',
  '  3. a later release: the contract step, marked `-- contract: <what> (expanded in 0.x.y / migration NNNN; code stopped using it in 0.x.z)`.',
  'If the classifier is wrong and the statement keeps the previous release working, mark it `-- compatible: <why>`.',
].join('\n');

/**
 * Applies markers and the transaction rules to the classified statements of one migration and returns the
 * results with their problems (empty = acceptable).
 * @param {Result[]} results @param {{ allIds: string[], releases: () => Map<string, Set<string>> | null, transactional: boolean }} ctx
 */
export function judge(results, ctx) {
  for (const r of results) {
    const rewrite = r.problems.includes('rewrite');
    r.problems = [];
    if (/CONCURRENTLY cannot run inside a transaction/.test(r.reason)) {
      r.problems.push(
        'CONCURRENTLY needs its own migration file whose first line is `-- migrate:no-transaction` (the runner wraps every other file in a transaction)',
      );
      continue;
    }
    const marker = r.marker;
    if (marker?.type === 'contract') {
      if (r.kind !== 'contract')
        r.warnings.push(
          `marked contract, but classified ${r.kind}: remove the marker if the statement is compatible`,
        );
      r.problems.push(...checkContractMarker(marker.text, r.migration, ctx.allIds, ctx.releases()));
      continue;
    }
    if (marker?.type === 'compatible') {
      if (marker.text.length < 10)
        r.problems.push(
          '`-- compatible:` needs a reason a reviewer can check (at least a short sentence)',
        );
      continue;
    }
    if (r.kind === 'contract')
      r.problems.push(`contract step without a marker: ${r.reason}.\n${HOW_TO_SPLIT}`);
    else if (r.kind === 'unknown')
      r.problems.push(
        `${r.reason}. Mark it \`-- compatible: <why the previous release keeps working>\`, or \`-- contract: ...\` if it breaks it.`,
      );
    if (rewrite) {
      r.problems.push(
        `rewrites every row of an existing table while holding an exclusive lock (the previous release waits): ${r.reason}. Add the column nullable (or with a constant default) and fill it in a worker job; if the table is known to be small, mark it \`-- compatible: <why>\`.`,
      );
    }
  }
  return results;
}

// ------------------------------------------------------------------------------------------------ whole directory

/** @param {string} dir */
export function loadMigrationFiles(dir) {
  return readdirSync(dir)
    .filter((f) => FILE_PATTERN.test(f))
    .sort()
    .map((file) => ({
      id: /** @type {string} */ (FILE_PATTERN.exec(file)?.[1]),
      file,
      sql: readFileSync(join(dir, file), 'utf8'),
    }));
}

/**
 * Release tags (`v0.3.6`) and the migration numbers each contained, read from git; null when git or the tags
 * are not available (a shallow CI checkout without tags).
 * @param {string} repoRoot
 */
export function releasesFromGit(repoRoot) {
  const tags = spawnSync('git', ['tag', '--list', 'v*'], { cwd: repoRoot, encoding: 'utf8' });
  if (tags.status !== 0) return null;
  const list = tags.stdout
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (!list.length) return null;
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  for (const tag of list) {
    const ls = spawnSync('git', ['ls-tree', '--name-only', `${tag}:apps/api/migrations`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    const ids =
      ls.status === 0
        ? ls.stdout
            .split('\n')
            .map((f) => FILE_PATTERN.exec(f.trim())?.[1])
            .filter((x) => x !== undefined)
        : [];
    out.set(tag.slice(1), new Set(/** @type {string[]} */ (ids)));
  }
  return out;
}

/**
 * Classifies every migration in order. Returns the per-migration results with problems for the enforced ones.
 * @param {Array<{ id: string, file: string, sql: string }>} files
 * @param {{ enforcedAfter?: number, releases?: () => Map<string, Set<string>> | null }} [opts]
 */
export function classifyAll(files, opts = {}) {
  const enforcedAfter = opts.enforcedAfter ?? ENFORCED_AFTER;
  /** @type {Map<string, Set<string>> | null | undefined} */
  let cache;
  const releases = () => {
    if (cache === undefined) cache = opts.releases ? opts.releases() : null;
    return cache;
  };
  const model = emptyModel();
  const allIds = files.map((f) => f.id);
  return files.map((f) => {
    const transactional = !NO_TX_MARKER.test(f.sql);
    const results = judge(classifyMigration({ id: f.id, sql: f.sql }, model), {
      allIds,
      releases,
      transactional,
    });
    return {
      id: f.id,
      file: f.file,
      enforced: Number(f.id) > enforcedAfter,
      transactional,
      results,
    };
  });
}

// ------------------------------------------------------------------------------------------------ CLI

function main() {
  const args = process.argv.slice(2);
  const flag = (/** @type {string} */ f) => args.includes(f);
  const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const dirArg = args.indexOf('--dir');
  const dir = dirArg !== -1 ? resolve(args[dirArg + 1] ?? '') : join(apiRoot, 'migrations');
  const all = flag('--all');
  const verbose = flag('--verbose');
  const files = loadMigrationFiles(dir);
  const report = classifyAll(files, { releases: () => releasesFromGit(resolve(apiRoot, '../..')) });

  if (flag('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  let failures = 0;
  const lines = [];
  const shown = report.filter((m) => all || m.enforced);
  for (const m of shown) {
    const counts = { expand: 0, contract: 0, data: 0, unknown: 0 };
    for (const r of m.results) counts[r.kind]++;
    lines.push(
      `${m.file}: ${m.results.length} statements: ${counts.expand} expand, ${counts.contract} contract, ${counts.data} data, ${counts.unknown} unknown${m.transactional ? '' : ' (no transaction)'}`,
    );
    for (const r of m.results) {
      const attention =
        r.kind === 'contract' || r.kind === 'unknown' || r.marker || r.problems.length > 0;
      if (!verbose && !attention && !(all && r.warnings.length)) continue;
      const mark = r.marker ? ` [${r.marker.type}: ${r.marker.text}]` : '';
      lines.push(`  ${m.file}:${r.line} ${r.kind.toUpperCase()}${mark} ${r.reason}`);
      if (verbose || attention) lines.push(`      ${r.text}`);
      for (const w of r.warnings) lines.push(`      warning: ${w}`);
      for (const p of r.problems) {
        if (m.enforced) failures++;
        const shownProblem = m.enforced ? p : (p.split('\n')[0] ?? p);
        lines.push(
          `      ${m.enforced ? 'ERROR' : 'would fail'}: ${shownProblem.replace(/\n/g, '\n      ')}`,
        );
      }
    }
  }
  if (!flag('--json')) {
    if (!shown.length) {
      lines.push(
        `No migrations after ${String(ENFORCED_AFTER).padStart(4, '0')}: nothing to check (0001-${String(ENFORCED_AFTER).padStart(4, '0')} were classified once, AUDIT B.61; --all prints that report).`,
      );
    }
    if (all) {
      const total = { expand: 0, contract: 0, data: 0, unknown: 0 };
      let marked = 0;
      for (const m of report)
        for (const r of m.results) {
          total[r.kind]++;
          if (r.marker) marked++;
        }
      const contractMigs = report
        .filter((m) => m.results.some((r) => r.kind === 'contract'))
        .map((m) => m.id);
      const unknownMigs = report
        .filter((m) => m.results.some((r) => r.kind === 'unknown'))
        .map((m) => m.id);
      lines.push('');
      lines.push(
        `Total: ${report.length} migrations, ${Object.values(total).reduce((a, b) => a + b, 0)} statements: ${total.expand} expand, ${total.contract} contract, ${total.data} data, ${total.unknown} unknown; ${marked} marked.`,
      );
      lines.push(
        `Migrations with a contract step (${contractMigs.length}): ${contractMigs.join(', ') || '-'}`,
      );
      lines.push(
        `Migrations with an unknown step (${unknownMigs.length}): ${unknownMigs.join(', ') || '-'}`,
      );
      const failing = report
        .filter((m) => m.results.some((r) => r.problems.length > 0))
        .map((m) => m.id);
      lines.push(
        `Migrations the CI rule would have failed (${failing.length}): ${failing.join(', ') || '-'}`,
      );
    }
    lines.push(
      failures
        ? `\n${failures} problem(s) in migrations after ${String(ENFORCED_AFTER).padStart(4, '0')}.`
        : 'Migration classifier: OK.',
    );
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  process.exit(failures ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(`migration classifier could not run: ${/** @type {Error} */ (err).stack ?? err}`);
    process.exit(2);
  }
}
