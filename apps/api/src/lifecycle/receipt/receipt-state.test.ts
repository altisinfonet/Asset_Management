import { describe, expect, it } from 'vitest';
import { canAnswer, canSort, stateAfter } from './receipt-state.js';

const open = (over: Partial<Parameters<typeof canAnswer>[0]> = {}) => ({
  asset_id: '0192a000-0000-7000-8000-0000000000a1',
  checked_in_at: null,
  acceptance_state: 'pending',
  acceptance_sorted_at: null,
  ...over,
});

describe("the receiver's confirmation states (ED-109)", () => {
  it('an open asset hand-over that is waiting or reported can be answered', () => {
    expect(canAnswer(open())).toBe(true);
    expect(canAnswer(open({ acceptance_state: 'declined' }))).toBe(true);
  });

  it.each([
    ['closed', { checked_in_at: new Date() }],
    ['already confirmed', { acceptance_state: 'accepted' }],
    ['not asked', { acceptance_state: 'not_required' }],
    ['sorted', { acceptance_state: 'declined', acceptance_sorted_at: new Date() }],
    ['an accessory', { asset_id: null }],
  ])('%s cannot be answered', (_name, over) => {
    expect(canAnswer(open(over))).toBe(false);
  });

  it('only an open, reported, unsorted hand-over can be marked as sorted', () => {
    expect(canSort(open({ acceptance_state: 'declined' }))).toBe(true);
    for (const over of [
      {},
      { acceptance_state: 'accepted' },
      { acceptance_state: 'not_required' },
      { acceptance_state: 'declined', checked_in_at: new Date() },
      { acceptance_state: 'declined', acceptance_sorted_at: new Date() },
      { acceptance_state: 'declined', asset_id: null },
    ]) {
      expect(canSort(open(over)), JSON.stringify(over)).toBe(false);
    }
  });

  it('an answer decides the state', () => {
    expect(stateAfter('confirmed')).toBe('accepted');
    expect(stateAfter('not_right')).toBe('declined');
  });
});
