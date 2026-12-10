import { describe, expect, it } from 'vitest';
import type { AccessRule } from './access.js';
import { PERMISSIONS } from './permissions.js';
import { SUPPORT_DENIED_PERMISSIONS, SUPPORT_SCOPES, supportVerdict } from './support-policy.js';

/** ED-82: what a support session may do, decided before the ordinary permission check. */
describe('supportVerdict (ED-82)', () => {
  const perm = (permission: string): AccessRule => ({ kind: 'permission', permission });

  it('a read-only session reads, and is refused every change but ending itself', () => {
    expect(supportVerdict(perm('asset:read'), 'GET', 'read_only')).toBe('allow');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(supportVerdict(perm('asset:update'), method, 'read_only')).toBe('read-only');
    }
    expect(
      supportVerdict({ kind: 'authenticated' }, 'POST', 'read_only', { endsSession: true }),
    ).toBe('allow');
    expect(supportVerdict({ kind: 'authenticated' }, 'GET', 'read_only')).toBe('allow');
  });

  it('"allow changes" changes records, but never the deny-list nor a person\'s own settings', () => {
    expect(supportVerdict(perm('asset:update'), 'PATCH', 'allow_changes')).toBe('allow');
    for (const denied of SUPPORT_DENIED_PERMISSIONS) {
      expect(supportVerdict(perm(denied), 'GET', 'allow_changes'), denied).toBe('not-allowed');
      expect(supportVerdict(perm(denied), 'POST', 'allow_changes'), denied).toBe('not-allowed');
    }
    expect(supportVerdict({ kind: 'self-service' }, 'GET', 'allow_changes')).toBe('not-allowed');
    expect(supportVerdict({ kind: 'self-service' }, 'POST', 'allow_changes')).toBe('not-allowed');
    expect(supportVerdict({ kind: 'authenticated' }, 'POST', 'allow_changes')).toBe('not-allowed');
    expect(supportVerdict({ kind: 'operator' }, 'GET', 'allow_changes')).toBe('not-allowed');
  });

  it('the support scopes are the permission catalogue without the deny-list', () => {
    expect([...SUPPORT_SCOPES, ...SUPPORT_DENIED_PERMISSIONS].sort()).toEqual(
      [...PERMISSIONS].sort(),
    );
    for (const p of ['license:reveal', 'organisation:manage', 'user:manage', 'apikey:manage']) {
      expect(SUPPORT_SCOPES).not.toContain(p);
    }
    expect(SUPPORT_SCOPES).toContain('user:read');
  });
});
