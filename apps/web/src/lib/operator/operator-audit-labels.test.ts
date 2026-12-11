import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n/translator';
import {
  actionKey,
  actionLabel,
  OPERATOR_ACTION_GROUPS,
  OPERATOR_ACTIONS,
  supportRequestLabel,
} from './audit-labels';

const { t } = createTranslator({ locale: 'en' });

/** The enum of `OperatorAuditEvent.action` in docs/engineering/openapi.yaml (the contract). */
function contractActions(): string[] {
  const yaml = readFileSync(
    join(import.meta.dirname, '../../../../../docs/engineering/openapi.yaml'),
    'utf8',
  );
  const schema = yaml.slice(yaml.indexOf('\n    OperatorAuditEvent:\n'));
  const action = schema.slice(schema.indexOf('\n        action:\n'));
  const list = action
    .slice(action.indexOf('\n          enum:\n') + 1)
    .split('\n')
    .slice(1);
  const out: string[] = [];
  for (const line of list) {
    const m = /^ {12}- (operator\.[a-z_.]+)$/.exec(line);
    if (!m) break;
    out.push(m[1]!);
  }
  return out;
}

describe('operator audit action labels (0.6.7)', () => {
  it('names every action of the contract in plain words', () => {
    const actions = contractActions();
    expect(actions.length).toBeGreaterThan(20);
    const missing = actions.filter((a) => {
      const label = t(actionKey(a));
      return label === actionKey(a) || label === a || label.startsWith('operator.');
    });
    expect(missing).toEqual([]);
    // and every one is in a group of the action filter
    expect([...OPERATOR_ACTIONS].sort()).toEqual([...actions].sort());
  });

  it('uses past-tense words, and other words for a failed sign-in and a refused support session', () => {
    expect(actionLabel(t, 'operator.login')).toBe('Signed in');
    expect(actionLabel(t, 'operator.login', { outcome: 'failed' })).toBe('Sign-in failed');
    expect(actionLabel(t, 'operator.organisation.suspend')).toBe('Suspended organisation');
    expect(actionLabel(t, 'operator.organisation.plan_set')).toBe('Changed plan');
    expect(actionLabel(t, 'operator.support.session_started')).toBe('Started support session');
    expect(actionLabel(t, 'operator.support.session_started', { outcome: 'failed' })).toBe(
      'Support session refused',
    );
    expect(actionLabel(t, 'operator.support.session_ended')).toBe('Support session ended');
    expect(actionLabel(t, 'operator.organisation.plan_checkout')).toBe('Plan paid by card');
    // an action of a newer API than this console shows its code
    expect(actionLabel(t, 'operator.organisation.something_new')).toBe(
      'operator.organisation.something_new',
    );
  });

  it('describes a support request from its method, path and refusal', () => {
    const say = (detail: Record<string, unknown>) => supportRequestLabel(t, detail);
    expect(say({ method: 'GET', path: '/v1/assets', status: 200 })).toBe('Support viewed assets');
    expect(say({ method: 'GET', path: '/v1/stock-items/1', status: 200 })).toBe(
      'Support viewed stock items',
    );
    expect(say({ method: 'GET', path: '/v1/licenses', status: 200 })).toBe(
      'Support viewed licences',
    );
    expect(say({ method: 'GET', path: '/v1/auth/me', status: 200 })).toBe(
      'Support viewed the session',
    );
    expect(say({ method: 'PATCH', path: '/v1/assets/x', status: 200 })).toBe(
      'Support changed assets',
    );
    expect(say({ method: 'DELETE', path: '/v1/people/x', status: 204 })).toBe(
      'Support deleted people',
    );
    expect(
      say({ method: 'PATCH', path: '/v1/assets/x', status: 403, refused: 'support-read-only' }),
    ).toBe('Support was refused (read-only)');
    expect(say({ method: 'GET', path: '/v1/api-keys', refused: 'support-not-allowed' })).toBe(
      'Support was refused (not allowed)',
    );
    expect(say({})).toBe('Support request to the app');
    expect(
      actionLabel(t, 'operator.support.request', {
        outcome: 'succeeded',
        detail: { method: 'GET', path: '/v1/locations' },
      }),
    ).toBe('Support viewed locations');
  });

  it('groups the actions for the filter without repeating one', () => {
    const all = Object.values(OPERATOR_ACTION_GROUPS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});
