import { ApiError } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import {
  daysBetween,
  defaultDueDate,
  dueDateProblem,
  duePresets,
  effectiveLoanDays,
  explainLoanFailure,
  itemFailure,
  lateDays,
  latestDueDate,
  loanBadge,
  loanRefusalText,
  notLendableStatus,
  pickBorrower,
  requestFailure,
  returnedText,
} from './loans';

const NOW = new Date(2026, 11, 2, 10, 0, 0); // 2 Dec 2026, local
const pool = (over: Record<string, unknown> = {}) =>
  ({
    effective_default_loan_days: 3,
    default_loan_days: null,
    max_loan_days: null,
    ...over,
  }) as never;
const problem = (status: number, body: Record<string, unknown>) =>
  new ApiError(String(body.detail ?? 'x'), status, body);

describe('due dates (ED-24, the desk)', () => {
  it('the pool lends for its effective default, cut to its longest loan', () => {
    expect(effectiveLoanDays(pool())).toBe(3);
    expect(effectiveLoanDays(pool({ effective_default_loan_days: 10, max_loan_days: 5 }))).toBe(5);
    expect(effectiveLoanDays(null)).toBe(7);
    expect(defaultDueDate(pool(), NOW)).toBe('2026-12-05');
    expect(latestDueDate(pool({ max_loan_days: 14 }), NOW)).toBe('2026-12-16');
    expect(latestDueDate(pool(), NOW)).toBeNull();
  });

  it('chips: Tomorrow, In a week, Pool default; none beyond the longest loan', () => {
    expect(duePresets(pool(), NOW)).toEqual([
      { label: 'Tomorrow', value: '2026-12-03' },
      { label: 'In a week', value: '2026-12-09' },
      { label: 'Pool default', value: '2026-12-05' },
    ]);
    expect(duePresets(pool({ max_loan_days: 3 }), NOW).map((c) => c.label)).toEqual([
      'Tomorrow',
      'Pool default',
    ]);
  });

  it('a due date is required, real, not past and within the pool', () => {
    expect(dueDateProblem('', pool(), NOW)).toBe('Choose a due date.');
    expect(dueDateProblem('2026-13-01', pool(), NOW)).toMatch(/YYYY-MM-DD/);
    expect(dueDateProblem('2026-12-01', pool(), NOW)).toBe('The due date cannot be in the past.');
    expect(dueDateProblem('2026-12-20', pool({ max_loan_days: 14 }), NOW)).toBe(
      'The pool allows loans until 2026-12-16 at most.',
    );
    expect(dueDateProblem('2026-12-02', pool(), NOW)).toBe('');
  });

  it('late days and the badge of a loan', () => {
    expect(daysBetween('2026-12-01', '2026-12-04')).toBe(3);
    expect(lateDays('2026-11-28', new Date('2026-12-02T10:00:00Z'))).toBe(4);
    expect(lateDays('2026-12-05', new Date('2026-12-02T10:00:00Z'))).toBe(0);
    expect(lateDays(null)).toBe(0);
    expect(loanBadge({ state: 'overdue', days_overdue: 5, expected_return: '2026-11-27' })).toEqual(
      { label: 'Overdue', tone: 'danger', line: '5 days late' },
    );
    expect(
      loanBadge({ state: 'due_today', days_overdue: 0, expected_return: '2026-12-02' }).label,
    ).toBe('Due today');
    expect(
      loanBadge(
        { state: 'on_loan', days_overdue: 0, expected_return: '2026-12-04' },
        new Date('2026-12-02T10:00:00Z'),
      ),
    ).toEqual({ label: 'On loan', tone: 'primary', line: 'due in 2 days' });
    expect(returnedText('AT-1', 0)).toBe('AT-1 returned.');
    expect(returnedText('AT-1', 1)).toBe('AT-1 returned, 1 day late.');
  });
});

describe('a scanned device and borrower (the desk)', () => {
  it('only deployable devices can be lent; out ones are left to the server', () => {
    expect(notLendableStatus({ status: { name: 'In repair', state_type: 'undeployable' } })).toBe(
      'In repair',
    );
    expect(notLendableStatus({ status: { name: 'Retired', state_type: 'archived' } })).toBe(
      'Retired',
    );
    expect(notLendableStatus({ status: { name: 'Ready', state_type: 'deployable' } })).toBeNull();
    expect(notLendableStatus({ status: { name: 'Out', state_type: 'deployed' } })).toBeNull();
    expect(notLendableStatus({ status: null })).toBeNull();
  });

  it('a badge, an email or a name picks one person; several without an exact match pick none', () => {
    const ana = { display_name: 'Ana Silva', email: 'ana@x.org', employee_ref: 'B-100' };
    const anna = { display_name: 'Anna Berg', email: 'anna@x.org', employee_ref: 'B-101' };
    expect(pickBorrower([ana], 'whatever')).toBe(ana);
    expect(pickBorrower([ana, anna], 'b-101')).toBe(anna);
    expect(pickBorrower([ana, anna], 'ANA@X.ORG')).toBe(ana);
    expect(pickBorrower([ana, anna], 'an')).toBeNull();
    expect(pickBorrower([ana], ' ')).toBeNull();
  });
});

describe('refusals in the desk words', () => {
  it('names each item failure', () => {
    const p = (status: number, code?: string, errors: Array<{ code: string }> = []) => ({
      status,
      ...(code ? { code } : {}),
      errors,
    });
    expect(itemFailure(p(404))).toBe('not_found');
    expect(itemFailure(p(422, 'validation', [{ code: 'not-in-pool' }]))).toBe('not_in_pool');
    expect(itemFailure(p(409, 'asset-already-checked-out'))).toBe('already_out');
    expect(itemFailure(p(409, 'asset-not-deployable'))).toBe('not_deployable');
    expect(itemFailure(p(409, 'loan-limit-reached'))).toBe('limit');
    expect(itemFailure(p(409, 'asset-not-checked-out'))).toBe('not_checked_out');
    expect(itemFailure(p(409, 'conflict'))).toBe('ambiguous');
    expect(itemFailure(p(500))).toBe('other');
  });

  it('names each request failure', () => {
    const r = (code: string | undefined, errors: Array<{ pointer: string; code: string }> = []) =>
      requestFailure({ status: 422, ...(code ? { code } : {}), errors });
    expect(r('loaner-pool-inactive')).toBe('pool_inactive');
    expect(r('no-loaner-available')).toBe('no_device');
    expect(r('loan-limit-reached')).toBe('limit');
    expect(r('validation', [{ pointer: '/person_id', code: 'not-eligible' }])).toBe('not_eligible');
    expect(r('validation', [{ pointer: '/borrower', code: 'inactive' }])).toBe('borrower_inactive');
    expect(r('validation', [{ pointer: '/person_id', code: 'invalid' }])).toBe(
      'borrower_not_found',
    );
    expect(r('validation', [{ pointer: '/expected_return', code: 'in-the-past' }])).toBe('past');
    expect(r('validation', [{ pointer: '/expected_return', code: 'exceeds-max-loan' }])).toBe(
      'too_late',
    );
    expect(r(undefined)).toBe('other');
  });

  it('the sentences of the desk', () => {
    const notInPool = problem(422, {
      code: 'validation',
      errors: [{ pointer: '/codes/0', code: 'not-in-pool', message: 'is not a member' }],
    });
    expect(loanRefusalText('loan', notInPool, 'AT-9', 'Ana')).toBe(
      'AT-9 is not in this loaner pool. Add it to the pool first.',
    );
    expect(loanRefusalText('return', notInPool, 'AT-9')).toBe('AT-9 is not a loaner device.');
    expect(loanRefusalText('loan', problem(404, { code: 'not-found' }), 'XYZ')).toBe(
      'No device matches "XYZ".',
    );
    expect(
      loanRefusalText('loan', problem(409, { code: 'asset-already-checked-out' }), 'AT-9'),
    ).toBe('AT-9 is already out.');
    expect(
      loanRefusalText(
        'loan',
        problem(409, { code: 'asset-not-deployable' }),
        'AT-9',
        'Ana',
        'Broken',
      ),
    ).toBe('AT-9 is Broken and cannot be lent. Choose another device.');
    expect(
      loanRefusalText('loan', problem(409, { code: 'loan-limit-reached' }), 'AT-9', 'Ana'),
    ).toBe('AT-9: Ana already holds the most devices this pool allows.');
    expect(
      loanRefusalText(
        'loan',
        problem(422, {
          code: 'validation',
          errors: [{ pointer: '/person_id', code: 'not-eligible' }],
        }),
        'AT-9',
        'Ana',
      ),
    ).toBe('Ana is not one of the people this pool lends to.');
    expect(
      loanRefusalText('loan-next', problem(409, { code: 'no-loaner-available' }), 'Pool'),
    ).toBe('No device of this pool is free.');
    expect(loanRefusalText('loan', problem(409, { code: 'loaner-pool-inactive' }), 'AT-9')).toBe(
      'This pool is switched off and lends nothing.',
    );
    expect(loanRefusalText('return', problem(409, { code: 'asset-not-checked-out' }), 'AT-9')).toBe(
      'AT-9 is not on loan.',
    );
    expect(loanRefusalText('loan', problem(403, { code: 'forbidden' }), 'AT-9')).toMatch(
      /role does not allow loans/,
    );
    expect(loanRefusalText('loan', new NetworkError(), 'AT-9')).toMatch(/Saved on this phone/);
  });

  it('the queue titles', () => {
    expect(
      explainLoanFailure('return', problem(409, { code: 'asset-not-checked-out' })).title,
    ).toBe('Not returned');
    expect(explainLoanFailure('loan', problem(409, { code: 'asset-already-checked-out' }))).toEqual(
      {
        title: 'Not lent',
        body: 'The device is already out.',
      },
    );
    expect(explainLoanFailure('loan', new NetworkError()).title).toBe('Could not reach the server');
  });
});
