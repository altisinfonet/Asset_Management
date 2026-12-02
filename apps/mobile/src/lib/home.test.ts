import { ACTIVE_ACTIONS, can, homeActions, roleLabel } from './home';

const keys = (perms: string[]) => homeActions(perms).map((a) => a.key);

/** The read permissions every built-in role has (apps/api/src/auth/permissions.ts, READ). */
const READ = [
  'asset:read',
  'catalog:read',
  'location:read',
  'person:read',
  'accessory:read',
  'consumable:read',
  'loaner:read',
  'repair:read',
  'import:read',
  'attachment:read',
  'company:read',
  'search:read',
  'department:read',
];

describe('role-aware home', () => {
  it('an administrator sees every action', () => {
    expect(keys(['*'])).toEqual([
      'scan',
      'checkout',
      'checkin',
      'transfer',
      'loaners',
      'repairs',
      'stocktake',
    ]);
    expect(roleLabel(['*'])).toBe('Administrator');
  });

  it('a technician sees scanning, custody, loaners, repairs and the stocktake', () => {
    const technician = [
      'asset:read',
      'asset:checkout',
      'asset:checkin',
      'loaner:checkout',
      'repair:manage',
      'location:read',
      'asset:update',
      'stocktake:read',
      'stocktake:manage',
    ];
    expect(keys(technician)).toEqual([
      'scan',
      'checkout',
      'checkin',
      'loaners',
      'repairs',
      'stocktake',
    ]);
    expect(roleLabel(technician)).toBe('Technician');
  });

  it('the stocktake follows stocktake:manage only (no longer asset:update or audit:read)', () => {
    expect(keys([...READ, 'asset:update', 'asset:checkout', 'asset:checkin'])).toEqual([
      'scan',
      'checkout',
      'checkin',
    ]);
    expect(keys([...READ, 'audit:read'])).toEqual(['scan']);
    expect(keys([...READ, 'stocktake:read'])).toEqual(['scan']);
    expect(keys(['asset:read', 'stocktake:manage'])).toEqual(['scan', 'stocktake']);
    expect(keys(['stocktake:*'])).toEqual(['stocktake']);
  });

  it('the built-in Viewer (all read permissions, location:read included) sees only scanning', () => {
    expect(keys(READ)).toEqual(['scan']);
    expect(roleLabel(READ)).toBe('Viewer');
  });

  it('the built-in Auditor sees scanning and the stocktake', () => {
    expect(
      keys([...READ, 'audit:read', 'user:read', 'role:read', 'stocktake:read', 'stocktake:manage']),
    ).toEqual(['scan', 'stocktake']);
  });

  it('the stocktake entry is active (0.3.5)', () => {
    expect(ACTIVE_ACTIONS).toContain('stocktake');
  });

  it('nothing for a principal without asset access', () => {
    expect(keys(['user:read'])).toEqual([]);
  });

  it('resource wildcards count like on the server', () => {
    expect(can(['asset:*'], 'asset:checkout')).toBe(true);
    expect(can(['asset:*'], 'repair:manage')).toBe(false);
  });
});
