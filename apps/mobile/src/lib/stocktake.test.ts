import { ApiError } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import {
  canChangeAssets,
  canMove,
  type CompleteResult,
  completeBody,
  completedText,
  decisionCounts,
  EMPTY_COUNTS,
  explainStocktakeFailure,
  foundLine,
  isOpen,
  itemLabel,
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
    expect(decisionCounts(decisions)).toEqual({ move: 1, ignore: 1, flag: 1 });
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
