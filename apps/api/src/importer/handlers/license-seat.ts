import type { LicensesService } from '../../licenses/index.js';
import { ApiProblem } from '../../platform/index.js';
import { RefResolver } from '../refs.js';
import type { MappedRecord, Outcome, RowIssue, Verdict } from '../types.js';
import { normKey } from '../values.js';
import {
  type EntityHandler,
  type HandlerEnv,
  type WorkRow,
  inNamedSavepoint,
  issuesOf,
  plainPointer,
  rehearse,
} from './shared.js';

const pointer = plainPointer({ person_id: 'assigned_to', asset_id: 'asset' });

/** What one row resolves to before anything is written. */
type Resolved =
  | { ok: false; issues: RowIssue[] }
  | {
      ok: true;
      licenseId: string;
      licenseName: string;
      holder: { type: 'person' | 'asset'; id: string; label: string };
      note?: string;
      warnings: RowIssue[];
    };

/**
 * Licence seat imports (M5-LIC-04, ED-66): one seat per row, for a person (email address or employee number,
 * through the importer's person resolver) or an asset (asset tag, else serial number), of a licence named by its
 * product (ignoring case). CREATE ONLY: a holder that already has a seat of the licence is skipped. Every seat is
 * assigned through `LicensesService.assign`, so the seat limit (409 `no-free-seat` becomes a row error with the
 * service's sentence), the one-seat-per-holder rule, the audit row and the event are the API's own.
 *
 * The dry run rehearses the whole batch in a savepoint that is rolled back at the end (ED-29) and assigns the rows
 * one after the other inside it, so a file that holds more seats than the licence has is refused on the rows past
 * the last free seat already in the dry run, exactly as the commit will.
 */
export class LicenseSeatHandler implements EntityHandler {
  constructor(private readonly licenses: LicensesService) {}

  keys(rec: MappedRecord): { k1: string | null; k2: string | null } {
    const lic = typeof rec.f.license === 'string' ? normKey(rec.f.license) : '';
    const person = rec.r.assigned_to ? normKey(rec.r.assigned_to) : '';
    const asset = typeof rec.f.asset === 'string' ? normKey(rec.f.asset) : '';
    if (!lic || (!person && !asset)) return { k1: null, k2: null };
    return { k1: `seat:${lic}|${person ? `p:${person}` : `a:${asset}`}`, k2: null };
  }

  async plan(env: HandlerEnv, rows: WorkRow[]): Promise<Verdict[]> {
    return rehearse(env.tx, async () => {
      const resolver = this.resolver(env);
      const out: Verdict[] = [];
      for (const row of rows) {
        try {
          out.push(
            await inNamedSavepoint(env.tx, 'import_row', () => this.planRow(env, resolver, row)),
          );
        } catch (err) {
          out.push({ plan: 'error', errors: issuesOf(err, pointer), warnings: [] });
        }
      }
      return out;
    });
  }

  private async planRow(env: HandlerEnv, resolver: RefResolver, row: WorkRow): Promise<Verdict> {
    const r = await this.resolve(env, resolver, row.mapped);
    if (!r.ok) return { plan: 'error', errors: r.issues, warnings: [] };
    if (await this.holds(env, r.licenseId, r.holder)) {
      return {
        plan: 'skip',
        errors: [],
        warnings: [...r.warnings, heldWarning(r.holder.label, r.licenseName)],
      };
    }
    if (row.dup_of !== null) {
      return {
        plan: 'skip',
        errors: [],
        warnings: [
          ...r.warnings,
          {
            field: null,
            code: 'duplicate-in-file',
            message: `Same seat as row ${row.dup_of} of the file; skipped.`,
          },
        ],
      };
    }
    // assigned for real inside the rehearsal: the next rows of the file see this seat taken
    await this.licenses.assign(env.auth, r.licenseId, this.body(r));
    return { plan: 'create', errors: [], warnings: r.warnings };
  }

  async apply(env: HandlerEnv, row: WorkRow): Promise<Outcome> {
    const resolver = this.memoResolver(env);
    const r = await this.resolve(env, resolver, row.mapped);
    if (!r.ok) return { result: 'error', errors: r.issues, warnings: [] };
    if (await this.holds(env, r.licenseId, r.holder)) {
      return {
        result: 'skipped',
        errors: [],
        warnings: [...r.warnings, heldWarning(r.holder.label, r.licenseName)],
        entityId: r.licenseId,
      };
    }
    try {
      const seat = await this.licenses.assign(env.auth, r.licenseId, this.body(r), {
        import_job_id: env.job.id,
        import_row: row.row_no,
      });
      return { result: 'created', errors: [], createdId: seat.id, warnings: r.warnings };
    } catch (err) {
      if (err instanceof ApiProblem)
        return { result: 'error', errors: issuesOf(err, pointer), warnings: r.warnings };
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------ helpers

  private body(r: Extract<Resolved, { ok: true }>) {
    return {
      ...(r.holder.type === 'person' ? { person_id: r.holder.id } : { asset_id: r.holder.id }),
      ...(r.note ? { note: r.note } : {}),
    };
  }

  private resolver(env: HandlerEnv): RefResolver {
    return new RefResolver(
      env.tx,
      env.auth,
      env.options,
      env.valueMap,
      env.refs,
      'commit',
      () => 'assigned_to',
      { import_job_id: env.job.id },
    );
  }

  private memoResolver(env: HandlerEnv): RefResolver {
    let r = env.memo.get('license_seat:commit') as RefResolver | undefined;
    if (!r) {
      r = this.resolver(env);
      env.memo.set('license_seat:commit', r);
    }
    return r;
  }

  private async holds(
    env: HandlerEnv,
    licenseId: string,
    holder: { type: 'person' | 'asset'; id: string },
  ): Promise<boolean> {
    const n = await env.tx.license_seat.count({
      where: {
        license_id: licenseId,
        unassigned_at: null,
        ...(holder.type === 'person' ? { person_id: holder.id } : { asset_id: holder.id }),
      },
    });
    return n > 0;
  }

  private async resolve(
    env: HandlerEnv,
    resolver: RefResolver,
    rec: MappedRecord,
  ): Promise<Resolved> {
    const issues: RowIssue[] = [];
    const warnings: RowIssue[] = [];
    const licenseText = typeof rec.f.license === 'string' ? rec.f.license : '';
    const personText = rec.r.assigned_to ?? '';
    const assetText = typeof rec.f.asset === 'string' ? rec.f.asset : '';
    if (!licenseText)
      issues.push({ field: 'license', code: 'required', message: 'The row names no licence.' });
    if (!personText && !assetText)
      issues.push({
        field: 'assigned_to',
        code: 'required',
        message: 'The row names no person and no asset.',
      });
    if (personText && assetText)
      issues.push({
        field: 'asset',
        code: 'invalid',
        message: 'A seat goes to a person or to an asset, not both: leave one of the two empty.',
      });
    if (issues.length > 0) return { ok: false, issues };

    const lic = await this.licenseByName(env, licenseText);
    if ('issue' in lic) return { ok: false, issues: [lic.issue] };

    let holder: { type: 'person' | 'asset'; id: string; label: string };
    if (personText) {
      const res = await resolver.resolve('person', personText);
      if (res.kind === 'error')
        return { ok: false, issues: [{ ...res.issue, field: 'assigned_to' }] };
      if (res.kind !== 'found')
        return {
          ok: false,
          issues: [
            {
              field: 'assigned_to',
              code: 'not-found',
              message: `No person "${personText.slice(0, 80)}".`,
            },
          ],
        };
      const made = resolver.createdName(res.id);
      if (made !== undefined)
        warnings.push({
          field: 'assigned_to',
          code: 'will-create',
          message: `Will create person "${made}"`,
        });
      holder = { type: 'person', id: res.id, label: res.name };
    } else {
      const asset = await this.assetByCode(env, assetText);
      if ('issue' in asset) return { ok: false, issues: [asset.issue] };
      holder = { type: 'asset', id: asset.id, label: asset.label };
    }
    const note = typeof rec.f.note === 'string' ? rec.f.note.slice(0, 2000) : undefined;
    return {
      ok: true,
      licenseId: lic.id,
      licenseName: lic.name,
      holder,
      ...(note ? { note } : {}),
      warnings,
    };
  }

  /** A live licence by product name, ignoring case and spaces (two licences of one name: the row says so). */
  private async licenseByName(
    env: HandlerEnv,
    text: string,
  ): Promise<{ id: string; name: string } | { issue: RowIssue }> {
    const key = normKey(text);
    const memoKey = `license_seat:license:${key}`;
    let hit = env.memo.get(memoKey) as Promise<Array<{ id: string; name: string }>> | undefined;
    if (!hit) {
      hit = env.tx.$queryRaw<Array<{ id: string; name: string }>>`
        select id, name from app.license
         where archived_at is null and lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = ${key}
         limit 2`;
      env.memo.set(memoKey, hit);
    }
    const rows = await hit;
    if (rows.length === 0)
      return {
        issue: {
          field: 'license',
          code: 'not-found',
          message: `No licence "${text.slice(0, 80)}". Import or create the licence first.`,
        },
      };
    if (rows.length > 1)
      return {
        issue: {
          field: 'license',
          code: 'ambiguous',
          message: `Two licences are called "${text.slice(0, 80)}"; rename one of them first.`,
        },
      };
    return rows[0]!;
  }

  /** A live asset by its tag (ignoring case), else its serial number (one asset only). */
  private async assetByCode(
    env: HandlerEnv,
    text: string,
  ): Promise<{ id: string; label: string } | { issue: RowIssue }> {
    const code = text.trim();
    const byTag = await env.tx.$queryRaw<
      Array<{ id: string; asset_tag: string; name: string | null }>
    >`
      select id, asset_tag, name from app.asset
       where archived_at is null and lower(asset_tag) = lower(${code}) limit 2`;
    const rows =
      byTag.length > 0
        ? byTag
        : await env.tx.$queryRaw<Array<{ id: string; asset_tag: string; name: string | null }>>`
            select id, asset_tag, name from app.asset
             where archived_at is null and lower(serial) = lower(${code}) limit 2`;
    if (rows.length === 0)
      return {
        issue: {
          field: 'asset',
          code: 'not-found',
          message: `No asset with the tag or serial number "${code.slice(0, 80)}".`,
        },
      };
    if (rows.length > 1)
      return {
        issue: {
          field: 'asset',
          code: 'ambiguous',
          message: `More than one asset has the serial number "${code.slice(0, 80)}"; use the asset tag.`,
        },
      };
    const a = rows[0]!;
    return { id: a.id, label: a.name ? `${a.asset_tag} ${a.name}` : a.asset_tag };
  }
}

const heldWarning = (holder: string, licence: string): RowIssue => ({
  field: null,
  code: 'exists',
  message: `${holder} already holds a seat of ${licence}; left unchanged.`,
});
