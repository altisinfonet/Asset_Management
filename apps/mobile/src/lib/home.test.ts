import { can, homeActions, roleLabel } from './home';

const keys = (perms: string[]) => homeActions(perms).map((a) => a.key);

describe('role-aware home', () => {
  it('an administrator sees every action', () => {
    expect(keys(['*'])).toEqual(['scan', 'checkout', 'checkin', 'loaners', 'repairs', 'stocktake']);
    expect(roleLabel(['*'])).toBe('Administrator');
  });

  it('a technician sees scanning, custody, loaners and repairs', () => {
    const technician = [
      'asset:read',
      'asset:checkout',
      'asset:checkin',
      'loaner:checkout',
      'repair:manage',
      'location:read',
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

  it('a viewer sees only scanning (and a stocktake needs location access)', () => {
    expect(keys(['asset:read'])).toEqual(['scan']);
    expect(keys(['asset:read', 'location:read'])).toEqual(['scan', 'stocktake']);
    expect(roleLabel(['asset:read'])).toBe('Viewer');
  });

  it('nothing for a principal without asset access', () => {
    expect(keys(['user:read'])).toEqual([]);
  });

  it('resource wildcards count like on the server', () => {
    expect(can(['asset:*'], 'asset:checkout')).toBe(true);
    expect(can(['asset:*'], 'repair:manage')).toBe(false);
  });
});
