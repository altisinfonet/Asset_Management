import { ApiError } from '@assettracker/api-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importsApi } from '@/lib/imports/api';
import { snipeApi, type SnipeItRun } from '@/lib/snipeit/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS, MOCK_SNIPE_FLAKY_TOKEN, MOCK_SNIPE_TOKEN } from './fixtures';
import {
  MOCK_SNIPE_SOURCE,
  resetMockSnipeTiming,
  setMockSnipeTiming,
  snipeData,
} from './snipeit-handlers';
import { w3 } from './w3-state';

/**
 * The Snipe-IT mock endpoints follow docs/engineering/openapi.yaml (tag Integrations, M5-SNIPE): the
 * token is never in an answer, the test answers 200 with a kind, a run walks fetching -> fetched ->
 * dry_running -> dry_run_done -> committing -> completed, the dry run builds child imports, the commit
 * needs the reviewed digest and an Idempotency-Key, cancel and resume follow the contract's states.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const codeOf = (error: ApiError) => (error.body as { code?: string }).code;

const URL_OK = 'https://snipe.example.com';

async function until(id: string, state: SnipeItRun['state']): Promise<SnipeItRun> {
  for (let i = 0; i < 400; i += 1) {
    const run = (await snipeApi.getRun(id)).value;
    if (run.state === state) return run;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`the run never reached ${state}`);
}

const start = (token = MOCK_SNIPE_TOKEN, extra: Record<string, unknown> = {}) =>
  snipeApi.createRun({ connection: { base_url: URL_OK, token }, ...extra });

describe('mock Snipe-IT importer (owner)', () => {
  beforeEach(() => {
    seedSession(MOCK_ACCOUNTS.owner);
    setMockSnipeTiming({ start: 0, stepMs: 1, throttleMs: 0, dryMs: 1, fetchRows: 500 });
  });
  afterEach(() => resetMockSnipeTiming());

  it('tests an address and token: ok, a refused token, a private address, garbage', async () => {
    const ok = await snipeApi.test({ base_url: URL_OK, token: MOCK_SNIPE_TOKEN });
    expect(ok).toMatchObject({ ok: true, kind: null, assets_total: 300 });
    expect(ok.estimate).toMatchObject({ exact: false });
    expect(ok.estimate!.minutes).toBeGreaterThan(0);
    const refused = await snipeApi.test({ base_url: URL_OK, token: 'wrong' });
    expect(refused).toMatchObject({ ok: false, kind: 'unauthorized', estimate: null });
    for (const host of [
      'https://localhost',
      'https://127.0.0.1',
      'https://10.1.2.3',
      'https://169.254.169.254',
    ]) {
      const blocked = await snipeApi.test({ base_url: host, token: MOCK_SNIPE_TOKEN });
      expect(blocked.kind).toBe('blocked-address');
    }
    const garbage = await snipeApi.test({ base_url: 'not an address', token: MOCK_SNIPE_TOKEN });
    expect(garbage.kind).toBe('invalid-url');
  });

  it('saves a connection without ever returning its token; edits need If-Match', async () => {
    const created = await snipeApi.createConnection({
      provider: 'snipeit',
      label: 'Production',
      base_url: `${URL_OK}/api/v1`,
      token: MOCK_SNIPE_TOKEN,
    });
    expect(created.value).toMatchObject({
      has_credential: true,
      saved: true,
      base_url: URL_OK,
      rate_per_minute: 120,
    });
    expect(JSON.stringify(created.value)).not.toContain(MOCK_SNIPE_TOKEN);
    const list = await snipeApi.listConnections();
    expect(list.map((c) => c.label)).toEqual(['Production']);
    expect(JSON.stringify(list)).not.toContain(MOCK_SNIPE_TOKEN);
    // a new address needs a new token
    const moved = await fails(
      snipeApi.updateConnection(created.value.id, { base_url: 'https://other.example.com' }),
    );
    expect(moved.status).toBe(422);
    const tested = await snipeApi.testConnection(created.value.id);
    expect(tested.ok).toBe(true);
    expect((await snipeApi.getConnection(created.value.id)).value.last_test_ok).toBe(true);
    // a stale If-Match is refused
    const stale = await fails(snipeApi.deleteConnection(created.value.id, 'W/"1"'));
    expect(stale.status).toBe(412);
    await snipeApi.deleteConnection(created.value.id);
    expect(await snipeApi.listConnections()).toEqual([]);
  });

  it('refuses a private address and an unknown saved connection when starting', async () => {
    const blocked = await fails(
      snipeApi.createRun({ connection: { base_url: 'https://10.0.0.5', token: MOCK_SNIPE_TOKEN } }),
    );
    expect(blocked.status).toBe(422);
    const unknown = await fails(
      snipeApi.createRun({ connection_id: '0190a6b2-0051-7000-8000-000000000999' }),
    );
    expect(unknown.status).toBe(422);
  });

  it('runs the whole migration: read, dry run with child imports, import, report', async () => {
    // hold the worker so the run is still reading
    setMockSnipeTiming({ start: 60_000 });
    const created = await start(MOCK_SNIPE_TOKEN, { include_history: true });
    expect(created.state).toBe('fetching');
    expect(created.estimate?.exact).toBe(false);
    // another run is refused while this one reads
    const busy = await fails(start());
    expect(busy.status).toBe(409);
    expect(codeOf(busy)).toBe('import-quota-exceeded');
    // nothing to import before the dry run
    const early = await fails(snipeApi.commit(created.id, 'a'.repeat(64), 'key-early'));
    expect(codeOf(early)).toBe('import-wrong-state');
    setMockSnipeTiming({ start: 0 });

    const fetched = await until(created.id, 'fetched');
    expect(fetched.counts.assets).toMatchObject({ source: 300, staged: 300 });
    expect(fetched.counts.history).toMatchObject({ source: MOCK_SNIPE_SOURCE.history });
    expect(fetched.counts.license_seats?.staged).toBe(45);
    expect(fetched.estimate?.exact).toBe(true);

    await snipeApi.dryRun(created.id);
    const reviewed = await until(created.id, 'dry_run_done');
    expect(reviewed.dry_run_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(reviewed.counts.assets!.plan).toEqual({ create: 295, update: 0, skip: 2, error: 3 });
    expect(reviewed.counts.assets!.reasons.map((r) => r.code)).toEqual([
      'missing-model',
      'duplicate-tag',
    ]);
    expect(Object.keys(reviewed.child_imports).sort()).toEqual([
      'asset',
      'license',
      'license_seat',
      'location',
      'person',
    ]);
    // the child import is a real import job with its rows (the existing review screens)
    const child = (await importsApi.get(reviewed.child_imports.asset!)).value;
    expect(child).toMatchObject({ source: 'snipeit', state: 'dry_run_done', rows_total: 300 });
    const errors = await importsApi.rows(child.id, { phase: 'dry_run', outcome: ['error'] });
    expect(errors.data).toHaveLength(3);

    const stale = await fails(snipeApi.commit(created.id, 'b'.repeat(64), 'key-stale'));
    expect(codeOf(stale)).toBe('import-stale-dry-run');
    const noKey = await fails(snipeApi.commit(created.id, reviewed.dry_run_digest!, ''));
    expect(noKey.status).toBe(400);

    await snipeApi.commit(created.id, reviewed.dry_run_digest!, 'key-commit');
    // the same key and body again: the first answer, not a second import
    const replay = await snipeApi.commit(created.id, reviewed.dry_run_digest!, 'key-commit');
    expect(replay.state).toBe('committing');
    const done = await until(created.id, 'completed');
    expect(done.counts.assets!.result).toEqual({ created: 295, updated: 0, skipped: 2, error: 3 });
    // the one-off connection is deleted with its token
    expect(done.connection_id).toBeNull();
    expect(snipeData().connections).toEqual([]);
    expect(w3().importJobs.find((j) => j.id === child.id)?.state).toBe('completed');

    // a second run of the same Snipe-IT updates instead of creating twice
    const again = await start();
    await until(again.id, 'fetched');
    await snipeApi.dryRun(again.id);
    const second = await until(again.id, 'dry_run_done');
    expect(second.counts.assets!.plan).toEqual({ create: 0, update: 295, skip: 2, error: 3 });
  });

  it('cancels a waiting run at once and a running one after its step; not a finished one', async () => {
    const run = await start();
    await until(run.id, 'fetched');
    const cancelled = await snipeApi.cancel(run.id);
    expect(cancelled.state).toBe('cancelled');
    const twice = await fails(snipeApi.cancel(run.id));
    expect(codeOf(twice)).toBe('import-wrong-state');

    setMockSnipeTiming({ start: 60_000 });
    const running = await start();
    const asked = await snipeApi.cancel(running.id);
    expect(asked).toMatchObject({ state: 'fetching', cancel_requested: true });
    setMockSnipeTiming({ start: 0 });
    await until(running.id, 'cancelled');
  });

  it('fails a run whose token is refused and resumes a run that timed out', async () => {
    const refused = await start('wrong-token');
    const failed = await until(refused.id, 'failed');
    expect(failed).toMatchObject({ failed_phase: 'fetching' });
    expect(failed.error).toMatch(/refused the API token/);

    const flaky = await start(MOCK_SNIPE_FLAKY_TOKEN);
    const stopped = await until(flaky.id, 'failed');
    expect(stopped.error).toMatch(/did not answer in time/);
    const resumed = await snipeApi.resume(flaky.id);
    expect(resumed.state).toBe('fetching');
    const fetched = await until(flaky.id, 'fetched');
    expect(fetched.counts.assets?.staged).toBe(300);
    const notFailed = await fails(snipeApi.resume(flaky.id));
    expect(codeOf(notFailed)).toBe('import-wrong-state');
  });

  it('cannot resume once the connection is gone', async () => {
    const saved = await snipeApi.createConnection({
      provider: 'snipeit',
      label: 'Flaky',
      base_url: URL_OK,
      token: MOCK_SNIPE_FLAKY_TOKEN,
    });
    const run = await snipeApi.createRun({ connection_id: saved.value.id });
    await until(run.id, 'failed');
    await snipeApi.deleteConnection(saved.value.id);
    const gone = await fails(snipeApi.resume(run.id));
    expect(gone.status).toBe(409);
    expect(codeOf(gone)).toBe('integration-connection-missing');
  });
});

describe('mock Snipe-IT importer (not an administrator)', () => {
  it('refuses a Viewer and an Asset manager (integration:manage)', async () => {
    for (const account of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager]) {
      seedSession(account);
      const denied = await fails(snipeApi.listRuns());
      expect(denied.status).toBe(403);
      const test = await fails(snipeApi.test({ base_url: URL_OK, token: MOCK_SNIPE_TOKEN }));
      expect(test.status).toBe(403);
    }
  });
});
