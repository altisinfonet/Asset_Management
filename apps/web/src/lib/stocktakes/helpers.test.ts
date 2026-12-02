import { describe, expect, it } from 'vitest';
import type { StocktakeItem } from './api';
import {
  allowedActions,
  applyBulk,
  defaultAction,
  finishBody,
  isVariance,
  keepRow,
  parsePlan,
  planSummary,
  pollInterval,
  POLL_MS,
  prunePlan,
  serializePlan,
  tabCount,
  tabQuery,
  varianceCount,
  type FinishDefaults,
} from './helpers';

const ROOM = '0190a6b2-0007-7000-8000-000000000003';
const GYM = '0190a6b2-0007-7000-8000-000000000005';

function item(id: string, patch: Partial<StocktakeItem>): StocktakeItem {
  return {
    id,
    stocktake_id: 's1',
    asset_id: `asset-${id}`,
    asset_tag: `AT-${id}`,
    asset_name: 'Chromebook',
    asset_status_name: 'Ready',
    asset_state_type: 'deployable',
    code: null,
    expected: true,
    result: 'pending',
    method: null,
    expected_location_id: ROOM,
    expected_location_name: 'Room 101',
    scanned_location_id: null,
    scanned_location_name: null,
    misplaced: false,
    counted_at: null,
    counted_by: null,
    counted_by_name: null,
    resolution: null,
    resolution_status: null,
    resolution_error: null,
    resolved_at: null,
    ...patch,
  };
}

const pending = item('1', {});
const found = item('2', { result: 'found', scanned_location_id: ROOM });
const missing = item('3', { result: 'missing' });
const stray = item('4', {
  expected: false,
  result: 'unexpected',
  expected_location_id: GYM,
  scanned_location_id: ROOM,
});
const unknown = item('5', {
  asset_id: null,
  asset_tag: null,
  expected: false,
  result: 'unknown',
  code: 'X1',
});
const misplaced = item('6', { result: 'found', scanned_location_id: GYM, misplaced: true });
const all = [pending, found, missing, stray, unknown, misplaced];
const IGNORE: FinishDefaults = { missing: 'ignore', unexpected: 'ignore' };
const ACT: FinishDefaults = { missing: 'mark_lost', unexpected: 'move' };

describe('stocktake tabs', () => {
  it('maps each tab to the item filter of the API', () => {
    expect(tabQuery('expected')).toEqual({ result: ['pending', 'found', 'missing'] });
    expect(tabQuery('pending')).toEqual({ result: ['pending'] });
    expect(tabQuery('variance')).toEqual({ variance: true });
    // no misplaced filter in the API: the found ones, kept when misplaced
    expect(tabQuery('misplaced')).toEqual({ result: ['found'] });
    expect(keepRow('misplaced', found)).toBe(false);
    expect(keepRow('misplaced', misplaced)).toBe(true);
    expect(keepRow('found', found)).toBe(true);
  });

  it('counts the tabs from the counts', () => {
    const counts = {
      expected: 10,
      found: 4,
      missing: 2,
      pending: 4,
      unexpected: 1,
      unknown: 1,
      misplaced: 1,
    };
    expect(varianceCount(counts)).toBe(9);
    expect(tabCount('variance', counts)).toBe(9);
    expect(tabCount('expected', counts)).toBe(10);
    expect(tabCount('misplaced', counts)).toBe(1);
  });
});

describe('live progress', () => {
  it('polls every 5 s while open or in progress and visible, never once closed', () => {
    expect(pollInterval({ status: 'open' }, true)).toBe(POLL_MS);
    expect(pollInterval({ status: 'in_progress' }, true)).toBe(5000);
    expect(pollInterval({ status: 'in_progress' }, false)).toBe(false);
    expect(pollInterval({ status: 'completed' }, true)).toBe(false);
    expect(pollInterval({ status: 'cancelled' }, true)).toBe(false);
    expect(pollInterval(undefined, true)).toBe(false);
  });
});

describe('resolutions', () => {
  it('knows what needs attention', () => {
    expect(all.filter(isVariance).map((i) => i.id)).toEqual(['1', '3', '4', '5', '6']);
  });

  it('offers mark lost to missing items and move to items counted elsewhere', () => {
    expect(allowedActions(pending, true)).toEqual(['mark_lost', 'ignore']);
    expect(allowedActions(missing, true)).toEqual(['mark_lost', 'ignore']);
    expect(allowedActions(stray, true)).toEqual(['move', 'ignore']);
    expect(allowedActions(misplaced, true)).toEqual(['move', 'ignore']);
    expect(allowedActions(unknown, true)).toEqual(['ignore']);
    expect(allowedActions(found, true)).toEqual([]);
    // an Auditor (no asset:update) can only ignore
    expect(allowedActions(missing, false)).toEqual(['ignore']);
    expect(allowedActions(stray, false)).toEqual(['ignore']);
  });

  it('applies the defaults like the API', () => {
    expect(defaultAction(pending, ACT)).toBe('mark_lost');
    expect(defaultAction(stray, ACT)).toBe('move');
    // a misplaced asset is not moved by default
    expect(defaultAction(misplaced, ACT)).toBe('ignore');
    expect(defaultAction(unknown, ACT)).toBe('ignore');
    expect(defaultAction(found, ACT)).toBeNull();
  });
});

describe('finish body', () => {
  it('sends the defaults and the per-item choices the items may take', () => {
    const plan = new Map([
      [missing.id, 'mark_lost' as const],
      [misplaced.id, 'move' as const],
      [found.id, 'mark_lost' as const], // counted meanwhile: dropped
    ]);
    expect(finishBody(all, plan, IGNORE, true, '  Q4 done ')).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: missing.id, action: 'mark_lost' },
        { item_id: misplaced.id, action: 'move' },
      ],
      note: 'Q4 done',
    });
  });

  it('ignores everything for someone who cannot edit assets', () => {
    const plan = new Map([
      [missing.id, 'mark_lost' as const],
      [unknown.id, 'ignore' as const],
    ]);
    expect(finishBody(all, plan, ACT, false)).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [{ item_id: unknown.id, action: 'ignore' }],
    });
  });

  it('sums what completing will do', () => {
    const plan = new Map([[misplaced.id, 'move' as const]]);
    expect(planSummary(all, plan, ACT, true)).toEqual({ mark_lost: 2, move: 2, ignore: 1 });
    expect(planSummary(all, plan, ACT, false)).toEqual({ mark_lost: 0, move: 0, ignore: 5 });
  });
});

describe('plan editing', () => {
  it('applies a bulk choice to the items that may take it', () => {
    const { plan, applied, skipped } = applyBulk(
      new Map(),
      [pending, stray, unknown],
      'mark_lost',
      true,
    );
    expect([...plan]).toEqual([[pending.id, 'mark_lost']]);
    expect(applied).toBe(1);
    expect(skipped).toBe(2);
    const reset = applyBulk(plan, [pending], 'default', true);
    expect(reset.plan.size).toBe(0);
    expect(applyBulk(new Map(), [missing], 'mark_lost', false).skipped).toBe(1);
  });

  it('prunes choices of items counted meanwhile', () => {
    const plan = new Map([
      [found.id, 'mark_lost' as const],
      [missing.id, 'mark_lost' as const],
      ['gone', 'ignore' as const],
    ]);
    expect([...prunePlan(plan, all)]).toEqual([
      [missing.id, 'mark_lost'],
      ['gone', 'ignore'],
    ]);
  });

  it('survives a reload through session storage text', () => {
    const plan = new Map([[missing.id, 'mark_lost' as const]]);
    expect(parsePlan(serializePlan(plan))).toEqual(plan);
    expect(parsePlan('not json').size).toBe(0);
    expect(parsePlan('[["x","explode"]]').size).toBe(0);
    expect(parsePlan(null).size).toBe(0);
  });
});
