import { describe, expect, it } from 'vitest';
import { detailRows, diffRows, diffValue, isSensitiveKey } from './diff';
import { entityHref, humanise, shortId } from './entities';
import {
  EMPTY_AUDIT_VIEW,
  auditParamsFromView,
  auditQueryFromView,
  auditViewFromParams,
  hasAuditFilters,
  nextDay,
} from './view';

const ID = '0190a6b2-0008-7000-8000-000000000001';

describe('audit view state', () => {
  it('reads and writes the filters of the address', () => {
    const view = auditViewFromParams(
      new URLSearchParams(
        `actor=${ID}&actor_type=user&entity_type=asset&entity_id=${ID}&action=asset.updated&from=2026-12-01&to=2026-12-08`,
      ),
    );
    expect(view).toEqual({
      actor: ID,
      actorType: 'user',
      entityType: 'asset',
      entityId: ID,
      action: 'asset.updated',
      from: '2026-12-01',
      to: '2026-12-08',
    });
    expect(auditViewFromParams(auditParamsFromView(view))).toEqual(view);
    expect(auditParamsFromView(EMPTY_AUDIT_VIEW).toString()).toBe('');
    expect(hasAuditFilters(EMPTY_AUDIT_VIEW)).toBe(false);
    expect(hasAuditFilters(view)).toBe(true);
  });

  it('drops values that cannot be right', () => {
    const view = auditViewFromParams(
      new URLSearchParams('actor=nope&actor_type=robot&entity_id=1&from=yesterday&to=2026-13'),
    );
    expect(view).toEqual(EMPTY_AUDIT_VIEW);
  });

  it('asks the API for whole UTC days (to up to the end of its day)', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(
      auditQueryFromView({ ...EMPTY_AUDIT_VIEW, actor: ID, from: '2026-12-01', to: '2026-12-08' }),
    ).toEqual({
      actor_user_id: ID,
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-09T00:00:00.000Z',
    });
    expect(auditQueryFromView(EMPTY_AUDIT_VIEW)).toEqual({});
  });
});

describe('audit diff', () => {
  it('knows the names of secrets, whatever their case or punctuation', () => {
    for (const key of ['password_hash', 'passwordHash', 'api_token', 'licenseKey', 'key_envelope'])
      expect(isSensitiveKey(key)).toBe(true);
    for (const key of ['name', 'seats', 'key_changed', 'has_key'])
      expect(isSensitiveKey(key)).toBe(false);
  });

  it('lists every changed field with both sides, secrets hidden and never their text', () => {
    const rows = diffRows({
      before: { name: 'Old', seats: 10, license_key: 'ABC-SECRET', notes: null },
      after: { name: 'New', seats: 12, license_key: '[REDACTED]', extra: { token: 't-1', a: 1 } },
    });
    expect(rows.map((r) => r.field)).toEqual(['name', 'seats', 'license_key', 'notes', 'extra']);
    expect(rows[0]).toEqual({
      field: 'name',
      before: { kind: 'text', text: 'Old' },
      after: { kind: 'text', text: 'New' },
    });
    expect(rows[2]).toEqual({
      field: 'license_key',
      before: { kind: 'hidden' },
      after: { kind: 'hidden' },
    });
    expect(rows[3]!.before).toEqual({ kind: 'text', text: '' });
    expect(rows[3]!.after).toEqual({ kind: 'none' });
    // nested secrets are scrubbed out of the JSON as well
    expect(rows[4]!.after).toEqual({ kind: 'text', text: '{"token":"[REDACTED]","a":1}' });
    expect(JSON.stringify(rows)).not.toContain('SECRET');
    expect(JSON.stringify(rows)).not.toContain('t-1');
  });

  it('shows the details of an entry, a redacted value as hidden', () => {
    expect(detailRows({ meta: { deleted: 3, password_hash: 'x', note: '[REDACTED]' } })).toEqual([
      { field: 'deleted', value: { kind: 'text', text: '3' } },
      { field: 'password_hash', value: { kind: 'hidden' } },
      { field: 'note', value: { kind: 'hidden' } },
    ]);
    expect(detailRows(null)).toEqual([]);
    expect(diffRows(null)).toEqual([]);
    expect(diffValue('x', false, 'y')).toEqual({ kind: 'none' });
  });
});

describe('audit entities', () => {
  it('links the records that have a page', () => {
    expect(entityHref('asset', ID)).toBe(`/assets/view?id=${ID}`);
    expect(entityHref('license', ID)).toBe(`/licenses/view?id=${ID}`);
    expect(entityHref('consumable', ID)).toBe(`/stock/view?kind=consumable&id=${ID}`);
    expect(entityHref('user', ID)).toBe('/settings/users');
    expect(entityHref('tenant_settings', ID)).toBeNull();
    expect(entityHref('asset', null)).toBeNull();
  });

  it('turns actions and kinds into words', () => {
    expect(humanise('asset.checked_out')).toBe('Asset checked out');
    expect(humanise('tenant_settings')).toBe('Tenant settings');
    expect(humanise('license.key_revealed')).toBe('Licence key revealed');
    expect(humanise('license_seat')).toBe('Licence seat');
    expect(shortId(ID)).toBe('0190a6b2');
  });
});
