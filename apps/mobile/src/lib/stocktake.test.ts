import { ApiError } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import {
  canChangeAssets,
  canMove,
  checkInState,
  type CompleteResult,
  completeBody,
  completedText,
  decisionAllowed,
  decisionCounts,
  decisionsFor,
  EMPTY_COUNTS,
  explainStocktakeFailure,
  foundLine,
  isOpen,
  itemLabel,
  lastDetail,
  missingAtFinish,
  outcomeWord,
  progressOf,
  type ScanResult,
  scanFeedback,
  scanText,
  scopeLine,
  type Stocktake,
  type StocktakeItem,
  statusLabel,
  unexpectedQuestion,
} from './stocktake';

const TECHNICIAN = ['asset:read', 'location:read', 'asset:update', 'stocktake:manage'];
const AUDITOR = ['asset:read', 'location:read', 'audit:read', 'stocktake:manage'];

const counts = (over: Partial<typeof EMPTY_COUNTS> = {}) => ({ ...EMPTY_COUNTS, ...over });

const item = (over: Partial<StocktakeItem> = {}): StocktakeItem =>
  ({
    id: 'i1',
    stocktake_id: 's1',
    asset_id: 'a1',
    asset_tag: 'AT-00501',
    asset_name: 'iPad 9th gen',
    asset_status_name: 'Ready',
    asset_state_type: 'deployable',
    code: null,
    expected: true,
    result: 'found',
    method: 'scan',
    expected_location_id: 'l1',
    expected_location_name: 'Library',
    scanned_location_id: 'l1',
    scanned_location_name: 'Library',
    misplaced: false,
    counted_at: null,
    counted_by: null,
    counted_by_name: null,
    resolution: null,
    resolution_status: null,
    resolution_error: null,
    resolved_at: null,
    unexpected_reason: null,
    checked_out: null,
    flagged: false,
    flagged_at: null,
    flagged_by: null,
    flagged_by_name: null,
    ...over,
  }) as StocktakeItem;

const scan = (
  outcome: ScanResult['outcome'],
  duplicate = false,
  over: Partial<StocktakeItem> = {},
): ScanResult => ({ outcome, duplicate, item: item(over), counts: counts() });

const session = (over: Partial<Stocktake> = {}): Stocktake =>
  ({
    id: 's1',
    name: 'Library Q4 audit',
    status: 'in_progress',
    location_id: 'l1',
    location_name: 'Library',
    include_sublocations: true,
    category_id: null,
    category_name: null,
    saved_view_id: null,
    saved_view_name: null,
    filters: {},
    note: null,
    counts: counts({ expected: 55, found: 34 }),
    progress_percent: 61,
    ...over,
  }) as Stocktake;

describe('the session header (MOB-06)', () => {
  it('"62%  34 of 55 found": found and missing of the expected set, rounded down; 100 when empty', () => {
    expect(progressOf(counts({ expected: 55, found: 34 }))).toBe(61);
    expect(progressOf(counts({ expected: 55, found: 30, missing: 4 }))).toBe(61);
    expect(progressOf(counts({ expected: 3, found: 2 }))).toBe(66);
    expect(progressOf(counts())).toBe(100);
    expect(foundLine(counts({ expected: 55, found: 34 }))).toBe('34 of 55 found');
  });

  it('open is open or in progress; the list row says the percent, Done or Cancelled', () => {
    expect(isOpen({ status: 'open' })).toBe(true);
    expect(isOpen({ status: 'in_progress' })).toBe(true);
    expect(isOpen({ status: 'completed' })).toBe(false);
    expect(statusLabel(session())).toBe('61%');
    expect(statusLabel(session({ status: 'completed' }))).toBe('Done');
    expect(statusLabel(session({ status: 'cancelled' }))).toBe('Cancelled');
  });

  it('the scope line: the place (and below), a saved filter, a category', () => {
    expect(scopeLine(session())).toBe('Library and below');
    expect(scopeLine(session({ include_sublocations: false }))).toBe('Library');
    expect(
      scopeLine(
        session({
          location_id: null,
          location_name: null,
          saved_view_id: 'v1',
          saved_view_name: 'Chromebooks',
        }),
      ),
    ).toBe('Filter: Chromebooks');
    expect(
      scopeLine(session({ saved_view_id: 'v1', saved_view_name: null, category_name: 'Tablets' })),
    ).toBe('A saved filter · Tablets · Library and below');
  });
});

describe('a scan answer', () => {
  it('haptics: a new find succeeds, a repeat or an unexpected one warns, unknown errs', () => {
    expect(scanFeedback(scan('found'))).toBe('success');
    expect(scanFeedback(scan('found', true))).toBe('warning');
    expect(scanFeedback(scan('unexpected'))).toBe('warning');
    expect(scanFeedback(scan('unknown'))).toBe('error');
  });

  it('the Last: word and the sentence', () => {
    expect(outcomeWord(scan('found'))).toBe('Found');
    expect(outcomeWord(scan('found', true))).toBe('Already counted');
    expect(outcomeWord(scan('unexpected'))).toBe('Unexpected');
    expect(outcomeWord(scan('unknown'))).toBe('Unknown');
    expect(scanText(scan('found'))).toBe('AT-00501 found.');
    expect(scanText(scan('found', true))).toBe('AT-00501 was already counted. Nothing changed.');
    expect(
      scanText(scan('unexpected', false, { asset_tag: 'AT-00911', expected_location_name: 'Gym' })),
    ).toBe('AT-00911 is not expected here: it is registered in Gym.');
    expect(scanText(scan('unexpected', true, { asset_tag: 'AT-00911' }))).toBe(
      'AT-00911 was already recorded as unexpected.',
    );
    expect(
      scanText(scan('unknown', false, { asset_id: null, asset_tag: null, code: 'XYZ-9' })),
    ).toBe('XYZ-9: no asset you can see has this label. Recorded as unknown.');
    expect(itemLabel({ asset_tag: null, code: null })).toBe('Unknown code');
  });

  it('the unexpected sheet asks "AT-00911 is registered in Gym."', () => {
    expect(unexpectedQuestion(item({ asset_tag: 'AT-00911', expected_location_name: 'Gym' }))).toBe(
      'AT-00911 is registered in Gym.',
    );
    expect(unexpectedQuestion(item({ expected_location_name: null }))).toBe(
      'AT-00501 has no registered place.',
    );
  });
});

describe('a checked-out or in-place asset found here (ED-54)', () => {
  const out = (over: Partial<NonNullable<StocktakeItem['checked_out']>> = {}) =>
    item({
      asset_tag: 'MOB00019',
      result: 'unexpected',
      expected: false,
      expected_location_name: 'Lab 1',
      unexpected_reason: 'checked_out',
      checked_out: {
        holder_type: 'person',
        holder_id: 'p1',
        holder_name: 'Julie Dahl',
        due_on: '2026-12-10',
        overdue: false,
        ...over,
      },
    });

  it('the choices by reason: never Move for a checked-out or in-place asset', () => {
    expect(decisionsFor('checked_out')).toEqual(['check_in', 'ignore', 'flag']);
    expect(decisionsFor('in_place')).toEqual(['ignore', 'flag']);
    expect(decisionsFor('elsewhere')).toEqual(['move', 'ignore', 'flag']);
    // an answer without a reason (an older server): as before
    expect(decisionsFor(null)).toEqual(['move', 'ignore', 'flag']);
    expect(decisionAllowed('move', 'checked_out')).toBe(false);
    expect(decisionAllowed('move', 'in_place')).toBe(false);
    expect(decisionAllowed('move', 'elsewhere')).toBe(true);
    expect(decisionAllowed('check_in', 'checked_out')).toBe(true);
    expect(decisionAllowed('check_in', 'elsewhere')).toBe(false);
    expect(decisionAllowed('check_in', 'in_place')).toBe(false);
    expect(decisionAllowed('check_in', undefined)).toBe(false);
    for (const r of ['checked_out', 'elsewhere', 'in_place', null] as const) {
      expect(decisionAllowed('ignore', r)).toBe(true);
      expect(decisionAllowed('flag', r)).toBe(true);
    }
  });

  it('the sheet and the Last: line say who holds it; the in-place sheet says it is registered here', () => {
    expect(unexpectedQuestion(out())).toBe(
      'MOB00019 is checked out to Julie Dahl, but it was found here.',
    );
    expect(unexpectedQuestion(out({ holder_name: null }))).toBe(
      'MOB00019 is checked out to someone, but it was found here.',
    );
    expect(unexpectedQuestion(out({ holder_name: null, holder_type: 'location' }))).toBe(
      'MOB00019 is checked out to another place, but it was found here.',
    );
    const answer: ScanResult = {
      outcome: 'unexpected',
      duplicate: false,
      item: out(),
      counts: counts(),
    };
    expect(lastDetail(answer)).toBe('checked out to Julie Dahl, found here');
    expect(scanText(answer)).toBe('MOB00019 is checked out to Julie Dahl, but it was found here.');
    expect(scanFeedback(answer)).toBe('warning');
    expect(lastDetail(scan('unexpected', false, { unexpected_reason: 'elsewhere' }))).toBeNull();
    expect(lastDetail(scan('found'))).toBeNull();
    const inPlace = item({
      asset_tag: 'AT-1',
      result: 'unexpected',
      unexpected_reason: 'in_place',
      expected_location_name: 'Lab 1 / Shelf A',
    });
    expect(unexpectedQuestion(inPlace)).toBe(
      'AT-1 is registered in Lab 1 / Shelf A, inside this place.',
    );
  });

  it('Check in here needs asset:checkin and a place; otherwise disabled with the reason', () => {
    expect(checkInState(['asset:checkin'], session())).toEqual({ enabled: true, reason: null });
    expect(checkInState(['*'], session()).enabled).toBe(true);
    expect(checkInState(AUDITOR, session())).toEqual({
      enabled: false,
      reason: 'Your role cannot check assets in.',
    });
    expect(checkInState(['asset:checkin'], session({ location_id: null }))).toEqual({
      enabled: false,
      reason: 'This stocktake has no place to check it in at.',
    });
  });

  it('Submit sends check_in (with the permission and a place), never a Move the item does not allow', () => {
    const perms = [...TECHNICIAN, 'asset:checkin'];
    const decisions = {
      c1: { action: 'check_in' as const, tag: 'MOB00019', reason: 'checked_out' as const },
      // a Move remembered for a checked-out or in-place item (an older app, or a stale answer)
      c2: { action: 'move' as const, tag: 'MOB00020', reason: 'checked_out' as const },
      c3: { action: 'move' as const, tag: 'AT-1', reason: 'in_place' as const },
      // a Move remembered without a reason: the reasons read at the finish decide
      c4: { action: 'move' as const, tag: 'AT-2' },
      c5: { action: 'move' as const, tag: 'AT-3' },
      c6: { action: 'flag' as const, tag: 'AT-4', reason: 'checked_out' as const },
    };
    const reasons = { c4: 'checked_out' as const, c5: 'elsewhere' as const };
    expect(completeBody({ markLost: false, decisions }, perms, session(), reasons)).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: 'c1', action: 'check_in' },
        { item_id: 'c5', action: 'move' },
      ],
    });
    // without asset:checkin (an Auditor) or without a place: no check_in
    expect(completeBody({ markLost: false, decisions }, AUDITOR, session()).resolutions).toEqual(
      [],
    );
    expect(
      completeBody({ markLost: false, decisions }, perms, session({ location_id: null }), reasons)
        .resolutions,
    ).toEqual([]);
    expect(decisionCounts(decisions)).toEqual({ move: 4, check_in: 1, ignore: 0, flag: 1 });
  });
});

describe('Submit (complete)', () => {
  const decisions = {
    u2: { action: 'ignore' as const, tag: 'AT-2' },
    u1: { action: 'move' as const, tag: 'AT-1' },
    u3: { action: 'flag' as const, tag: 'AT-3' },
  };

  it('a technician: mark the missing lost, Move and Ignore as resolutions, Flag sends nothing', () => {
    expect(
      completeBody({ markLost: true, decisions, note: ' shelf 3 ' }, TECHNICIAN, session()),
    ).toEqual({
      missing_action: 'mark_lost',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: 'u1', action: 'move' },
        { item_id: 'u2', action: 'ignore' },
      ],
      note: 'shelf 3',
    });
  });

  it('an auditor (no asset:update): never mark_lost or move, even if asked', () => {
    expect(canChangeAssets(AUDITOR)).toBe(false);
    expect(canMove(AUDITOR, session())).toBe(false);
    expect(completeBody({ markLost: true, decisions }, AUDITOR, session())).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [{ item_id: 'u2', action: 'ignore' }],
    });
  });

  it('a stocktake without a place cannot move anything', () => {
    const noPlace = session({ location_id: null });
    expect(canMove(TECHNICIAN, noPlace)).toBe(false);
    expect(completeBody({ markLost: false, decisions }, TECHNICIAN, noPlace).resolutions).toEqual([
      { item_id: 'u2', action: 'ignore' },
    ]);
  });

  it('the finish counts: missing at finish includes those not counted; decisions by kind', () => {
    expect(missingAtFinish(counts({ missing: 2, pending: 3 }))).toBe(5);
    expect(decisionCounts(decisions)).toEqual({ move: 1, check_in: 0, ignore: 1, flag: 1 });
  });

  it('what Submit did', () => {
    const r = { summary: { applied: 3, failed: 1, ignored: 2 } } as CompleteResult;
    expect(completedText(r)).toBe(
      'Stocktake completed: 3 changes applied, 2 left as they were, 1 could not be applied.',
    );
    expect(
      completedText({ summary: { applied: 1, failed: 0, ignored: 1 } } as CompleteResult),
    ).toBe('Stocktake completed: 1 change applied, 1 left as it was.');
  });
});

describe('refusals in words', () => {
  const err = (status: number, body: Record<string, unknown> = {}) =>
    new ApiError('refused', status, body);

  it('closed, not allowed, not found, not expected, offline, too many unknown codes', () => {
    expect(explainStocktakeFailure(err(409, { code: 'stocktake-closed' })).title).toBe(
      'Stocktake closed',
    );
    expect(explainStocktakeFailure(err(403, { code: 'forbidden' })).title).toBe('Not allowed');
    expect(explainStocktakeFailure(err(404, { code: 'not-found' })).title).toBe('Not found');
    expect(
      explainStocktakeFailure(
        err(422, { code: 'validation', errors: [{ pointer: '/result', code: 'not-expected' }] }),
      ).title,
    ).toBe('Not expected here');
    expect(
      explainStocktakeFailure(
        err(422, { code: 'validation', errors: [{ message: 'location outside the place' }] }),
      ).body,
    ).toBe('location outside the place');
    expect(explainStocktakeFailure(new NetworkError()).title).toBe('Could not reach the server');
    expect(explainStocktakeFailure(err(429, { code: 'rate-limited' })).title).toBe(
      'Too many unknown codes',
    );
    expect(explainStocktakeFailure(err(409, { code: 'idempotency-key-in-flight' })).title).toBe(
      'Still being processed',
    );
    expect(explainStocktakeFailure(new Error('x')).title).toBe('Something went wrong');
  });
});
