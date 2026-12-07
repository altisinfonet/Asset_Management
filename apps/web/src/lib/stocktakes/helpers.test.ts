import { describe, expect, it } from 'vitest';
import type { StocktakeItem } from './api';
import {
  actionChoices,
  allowedActions,
  applyBulk,
  canMove,
  defaultAction,
  finishBody,
  isVariance,
  keepRow,
  parsePlan,
  permissionNote,
  planSummary,
  pollInterval,
  POLL_MS,
  serializePlan,
  tabCount,
  tabQuery,
  varianceCount,
  type AssetPerms,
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
    unexpected_reason: null,
    checked_out: null,
    flagged: false,
    flagged_at: null,
    flagged_by: null,
    flagged_by_name: null,
    ...patch,
  };
}

const pending = item('1', {});
const found = item('2', { result: 'found', scanned_location_id: ROOM });
const missing = item('3', { result: 'missing' });
const stray = item('4', {
  expected: false,
  result: 'unexpected',
  unexpected_reason: 'elsewhere',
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
/** Registered in the room it was counted in, checked out to Julie Dahl (the founder's MOB00019). */
const checkedOut = item('7', {
  expected: false,
  result: 'unexpected',
  unexpected_reason: 'checked_out',
  expected_location_id: ROOM,
  scanned_location_id: ROOM,
  checked_out: {
    holder_type: 'person',
    holder_id: 'p1',
    holder_name: 'Julie Dahl',
    due_on: '2026-12-10',
    overdue: false,
  },
});
/** Registered at the counted place (added after the start): never moved there. */
const inPlace = item('8', {
  expected: false,
  result: 'unexpected',
  unexpected_reason: 'in_place',
  expected_location_id: ROOM,
  scanned_location_id: ROOM,
});
const all = [pending, found, missing, stray, unknown, misplaced];
const IGNORE: FinishDefaults = { missing: 'ignore', unexpected: 'ignore' };
const ACT: FinishDefaults = { missing: 'mark_lost', unexpected: 'move' };
const ALL: AssetPerms = { update: true, checkin: true };
const AUDITOR: AssetPerms = { update: false, checkin: false };

describe('stocktake tabs', () => {
  it('maps each tab to the item filter of the API', () => {
    expect(tabQuery('expected')).toEqual({ result: ['pending', 'found', 'missing'] });
    expect(tabQuery('pending')).toEqual({ result: ['pending'] });
    expect(tabQuery('variance')).toEqual({ variance: true });
    expect(tabQuery('misplaced')).toEqual({ misplaced: true });
    expect(tabQuery('checked_out')).toEqual({ checked_out: true });
    expect(tabQuery('flagged')).toEqual({ flagged: true });
    expect(keepRow('misplaced', found)).toBe(false);
    expect(keepRow('misplaced', misplaced)).toBe(true);
    expect(keepRow('found', found)).toBe(true);
    expect(keepRow('checked_out', checkedOut)).toBe(true);
    expect(keepRow('checked_out', stray)).toBe(false);
    expect(keepRow('flagged', { ...found, flagged: true })).toBe(true);
    expect(keepRow('flagged', found)).toBe(false);
  });

  it('counts the tabs from the counts: Needs attention is the API’s needs_attention', () => {
    const counts = {
      expected: 10,
      found: 4,
      missing: 2,
      pending: 4,
      unexpected: 2,
      unknown: 1,
      misplaced: 1,
      checked_out: 1,
      flagged: 2,
      needs_attention: 11,
    };
    expect(varianceCount(counts)).toBe(11);
    expect(tabCount('variance', counts)).toBe(11);
    expect(tabCount('expected', counts)).toBe(10);
    expect(tabCount('misplaced', counts)).toBe(1);
    expect(tabCount('checked_out', counts)).toBe(1);
    expect(tabCount('flagged', counts)).toBe(2);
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
  it('knows what needs attention, flagged items included', () => {
    expect(all.filter(isVariance).map((i) => i.id)).toEqual(['1', '3', '4', '5', '6']);
    expect(isVariance(checkedOut)).toBe(true);
    expect(isVariance({ ...found, flagged: true })).toBe(true);
  });

  it('offers mark lost to missing items and move to items counted elsewhere', () => {
    expect(allowedActions(pending, ALL)).toEqual(['mark_lost', 'ignore']);
    expect(allowedActions(missing, ALL)).toEqual(['mark_lost', 'ignore']);
    expect(allowedActions(stray, ALL)).toEqual(['move', 'ignore']);
    expect(allowedActions(misplaced, ALL)).toEqual(['move', 'ignore']);
    expect(allowedActions(unknown, ALL)).toEqual(['ignore']);
    expect(allowedActions(found, ALL)).toEqual([]);
    // an Auditor (no asset:update) can only ignore
    expect(allowedActions(missing, AUDITOR)).toEqual(['ignore']);
    expect(allowedActions(stray, AUDITOR)).toEqual(['ignore']);
  });

  it('offers Check in here and Ignore to a checked-out asset found here, never Move or Mark lost', () => {
    expect(canMove(checkedOut)).toBe(false);
    expect(allowedActions(checkedOut, ALL)).toEqual(['check_in', 'ignore']);
    // registered here: never moved here
    expect(canMove(inPlace)).toBe(false);
    expect(allowedActions(inPlace, ALL)).toEqual(['ignore']);
    // whatever the reason says, an asset registered where it was counted is never moved
    expect(canMove({ ...stray, expected_location_id: ROOM })).toBe(false);
    // an older row without a reason is not moved either
    expect(canMove({ ...stray, unexpected_reason: null })).toBe(false);
    // a flagged found asset can only be ignored
    expect(allowedActions({ ...found, flagged: true }, ALL)).toEqual(['ignore']);
  });

  it('keeps the choices a permission forbids in the menu, off with the permission it needs', () => {
    expect(actionChoices(checkedOut, { update: true, checkin: false })).toEqual([
      { action: 'check_in', allowed: false, needs: 'checkin' },
      { action: 'ignore', allowed: true },
    ]);
    expect(actionChoices(missing, AUDITOR)).toEqual([
      { action: 'mark_lost', allowed: false, needs: 'update' },
      { action: 'ignore', allowed: true },
    ]);
    expect(actionChoices(stray, AUDITOR)[0]).toEqual({
      action: 'move',
      allowed: false,
      needs: 'update',
    });
    // a Technician without asset:update still checks in
    expect(allowedActions(checkedOut, { update: false, checkin: true })).toEqual([
      'check_in',
      'ignore',
    ]);
  });

  it('says what the person cannot do', () => {
    expect(permissionNote(ALL)).toBeNull();
    expect(permissionNote(AUDITOR)).toBe('stocktakes.view.noAssetUpdate');
    expect(permissionNote({ update: false, checkin: true })).toBe(
      'stocktakes.view.noAssetUpdateCanCheckIn',
    );
    expect(permissionNote({ update: true, checkin: false })).toBe('stocktakes.view.noCheckIn');
  });

  it('applies the defaults like the API', () => {
    expect(defaultAction(pending, ACT)).toBe('mark_lost');
    expect(defaultAction(stray, ACT)).toBe('move');
    // a misplaced asset is not moved by default
    expect(defaultAction(misplaced, ACT)).toBe('ignore');
    expect(defaultAction(unknown, ACT)).toBe('ignore');
    expect(defaultAction(found, ACT)).toBeNull();
    // a checked-out asset is ignored unless Check in here is chosen; one registered here too
    expect(defaultAction(checkedOut, ACT)).toBe('ignore');
    expect(defaultAction(inPlace, ACT)).toBe('ignore');
    // a found asset that is only flagged gets no resolution
    expect(defaultAction({ ...found, flagged: true }, ACT)).toBeNull();
  });
});

describe('finish body', () => {
  it('sends the defaults and the per-item choices the items may take', () => {
    const plan = new Map([
      [missing.id, 'mark_lost' as const],
      [misplaced.id, 'move' as const],
      [found.id, 'mark_lost' as const], // counted meanwhile: dropped
    ]);
    expect(finishBody(all, plan, IGNORE, ALL, '  Q4 done ')).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: missing.id, action: 'mark_lost' },
        { item_id: misplaced.id, action: 'move' },
      ],
      note: 'Q4 done',
    });
  });

  it('sends check_in for a checked-out asset, and never move for it', () => {
    const plan = new Map([
      [checkedOut.id, 'check_in' as const],
      [inPlace.id, 'move' as const], // never moved: dropped
    ]);
    expect(finishBody([checkedOut, inPlace], plan, ACT, ALL).resolutions).toEqual([
      { item_id: checkedOut.id, action: 'check_in' },
    ]);
    expect(
      finishBody([checkedOut], new Map([[checkedOut.id, 'move' as const]]), ACT, ALL).resolutions,
    ).toEqual([]);
    // without asset:checkin the choice is not sent
    expect(
      finishBody([checkedOut], new Map([[checkedOut.id, 'check_in' as const]]), ACT, {
        update: true,
        checkin: false,
      }).resolutions,
    ).toEqual([]);
  });

  it('ignores everything for someone who cannot edit assets', () => {
    const plan = new Map([
      [missing.id, 'mark_lost' as const],
      [unknown.id, 'ignore' as const],
    ]);
    expect(finishBody(all, plan, ACT, AUDITOR)).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [{ item_id: unknown.id, action: 'ignore' }],
    });
  });

  it('sums what completing will do', () => {
    const plan = new Map([
      [misplaced.id, 'move' as const],
      [checkedOut.id, 'check_in' as const],
    ]);
    const items = [...all, checkedOut, inPlace];
    expect(planSummary(items, plan, ACT, ALL)).toEqual({
      mark_lost: 2,
      move: 2,
      check_in: 1,
      ignore: 2,
      ignore_missing: 0,
    });
    expect(planSummary(items, plan, ACT, AUDITOR)).toEqual({
      mark_lost: 0,
      move: 0,
      check_in: 0,
      ignore: 7,
      ignore_missing: 2,
    });
  });
});

describe('plan editing', () => {
  it('applies a bulk choice to the items that may take it', () => {
    const { plan, applied, skipped } = applyBulk(
      new Map(),
      [pending, stray, unknown],
      'mark_lost',
      ALL,
    );
    expect([...plan]).toEqual([[pending.id, 'mark_lost']]);
    expect(applied).toBe(1);
    expect(skipped).toBe(2);
    const reset = applyBulk(plan, [pending], 'default', ALL);
    expect(reset.plan.size).toBe(0);
    expect(applyBulk(new Map(), [missing], 'mark_lost', AUDITOR).skipped).toBe(1);
  });

  it('applies Check in here only to the selected checked-out assets, and Move never to them', () => {
    const checkIn = applyBulk(new Map(), [checkedOut, stray, inPlace], 'check_in', ALL);
    expect([...checkIn.plan]).toEqual([[checkedOut.id, 'check_in']]);
    expect(checkIn.skipped).toBe(2);
    const move = applyBulk(new Map(), [checkedOut, stray, inPlace], 'move', ALL);
    expect([...move.plan]).toEqual([[stray.id, 'move']]);
    expect(move.skipped).toBe(2);
    expect(
      applyBulk(new Map(), [checkedOut], 'check_in', { update: true, checkin: false }).skipped,
    ).toBe(1);
  });

  it('survives a reload through session storage text', () => {
    const plan = new Map([
      [missing.id, 'mark_lost' as const],
      [checkedOut.id, 'check_in' as const],
    ]);
    expect(parsePlan(serializePlan(plan))).toEqual(plan);
    expect(parsePlan('not json').size).toBe(0);
    expect(parsePlan('[["x","explode"]]').size).toBe(0);
    expect(parsePlan(null).size).toBe(0);
  });
});
