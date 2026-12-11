import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDocument } from '../../test/support/contract.js';
import { OPERATOR_ACTIONS } from './operator-actions.js';
import { csvCells, redactDetail } from './operator-audit.service.js';

/** Every `.ts` file under `dir` (tests excluded). */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'generated' ? [] : sources(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}

describe('operator audit actions (0.6.7)', () => {
  it('the contract enum of OperatorAuditEvent.action is OPERATOR_ACTIONS', () => {
    const doc = loadDocument() as unknown as {
      components: { schemas: Record<string, { properties: Record<string, { enum?: string[] }> }> };
    };
    const contract = doc.components.schemas.OperatorAuditEvent!.properties.action!.enum;
    expect([...(contract ?? [])].sort()).toEqual([...OPERATOR_ACTIONS].sort());
  });

  it('every action the api writes is in OPERATOR_ACTIONS (a new writer must add its action there)', () => {
    const src = join(import.meta.dirname, '..');
    const written = new Set<string>();
    for (const file of sources(src).filter((f) => !f.endsWith('operator-actions.ts'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/'(operator\.[a-z_]+\.?[a-z_.]*)'/g)) {
        // action names only: the cookie and config names of the console are not actions
        if (/^operator\.(login|logout|[a-z]+\.[a-z_]+)$/.test(m[1]!)) written.add(m[1]!);
      }
    }
    // every action but the approval of a second Free organisation (no longer written since 0.6.7) has a writer
    expect(written.size).toBe(OPERATOR_ACTIONS.length - 1);
    const unknown = [...written].filter(
      (a) => !(OPERATOR_ACTIONS as readonly string[]).includes(a) && a !== 'operator.support.%',
    );
    expect(unknown).toEqual([]);
  });
});

describe('the detail as shown and exported', () => {
  it('redacts secrets by key and token-like path segments, keeps uuids', () => {
    const out = redactDetail({
      session_id: '0190a6b2-0000-7000-8000-000000000001',
      method: 'GET',
      path: '/v1/assets/0190a6b2-0000-7000-8000-0000000000aa/files/aZ9_kQ2mT8xLp4Vr7Ns1Wd3Fg6Hj0Yc5Bb',
      status: 200,
      token: 'abc',
      nested: { client_secret: 'x', fine: 'y' },
    });
    expect(out).toEqual({
      session_id: '0190a6b2-0000-7000-8000-000000000001',
      method: 'GET',
      path: '/v1/assets/0190a6b2-0000-7000-8000-0000000000aa/files/[REDACTED]',
      status: 200,
      token: '[REDACTED]',
      nested: { client_secret: '[REDACTED]', fine: 'y' },
    });
  });

  it('puts a support request in its own columns and the rest of the detail as JSON', () => {
    const base = {
      id: '0190a6b2-0000-7000-8000-000000000002',
      at: '2026-12-11T12:41:00.000Z',
      operator_id: null,
      operator_email: 'ops@example.com',
      outcome: 'failed',
      organisation_id: null,
      organisation_name: '=HYPERLINK("x")',
      ip: '203.0.113.10',
      user_agent: 'Firefox',
      request_id: 'req-1',
      group: null,
    };
    const support = csvCells({
      ...base,
      action: 'operator.support.request',
      detail: {
        session_id: 's1',
        method: 'PATCH',
        path: '/v1/assets',
        status: 403,
        refused: 'support-read-only',
      },
    });
    expect(support.slice(10)).toEqual([
      's1',
      'PATCH',
      '/v1/assets',
      403,
      '{"refused":"support-read-only"}',
    ]);
    const plan = csvCells({
      ...base,
      action: 'operator.organisation.plan_payment',
      detail: { status: 'grace', session_id: 'op-session' },
    });
    expect(plan.slice(10)).toEqual([
      null,
      null,
      null,
      null,
      '{"status":"grace","session_id":"op-session"}',
    ]);
  });
});
