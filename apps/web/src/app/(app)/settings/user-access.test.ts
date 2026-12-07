import { describe, expect, it } from 'vitest';
import { assignmentsFrom } from './user-access';

describe('assignmentsFrom: company grants (AT-010)', () => {
  const company = {
    role_id: 'role-tech',
    scope_type: 'company' as const,
    company_id: 'company-1',
    location_id: null,
  };

  it('keeps an existing company grant unchanged', () => {
    expect(assignmentsFrom({ role_0: 'role-tech', scope_0: 'company' }, 1, [company])).toEqual([
      { role_id: 'role-tech', scope_type: 'company', company_id: 'company-1' },
    ]);
  });

  it('grants another role for the whole organisation (no new company grant; the same access)', () => {
    expect(assignmentsFrom({ role_0: 'role-viewer', scope_0: 'company' }, 1, [company])).toEqual([
      { role_id: 'role-viewer', scope_type: 'tenant' },
    ]);
  });

  it('never makes a company grant without one to keep', () => {
    expect(assignmentsFrom({ role_0: 'role-tech', scope_0: 'company' }, 1, [])).toEqual([
      { role_id: 'role-tech', scope_type: 'tenant' },
    ]);
  });
});
