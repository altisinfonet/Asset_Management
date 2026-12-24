/**
 * The states of the receiver's confirmation (V1.1-6, ED-109), on the hand-over (`app.assignment`):
 * not asked (`not_required`) or waiting (`pending`), then confirmed (`accepted`) or reported as not
 * right (`declined`); a report can still be confirmed, or a staff member marks it as sorted (final).
 */
export type ReceiptAnswer = 'confirmed' | 'not_right';

interface HandOver {
  asset_id: string | null;
  checked_in_at: Date | null;
  acceptance_state: string;
  acceptance_sorted_at: Date | null;
}

const openAsset = (a: HandOver): boolean =>
  a.asset_id !== null && a.checked_in_at === null && a.acceptance_sorted_at === null;

export function canAnswer(a: HandOver): boolean {
  return openAsset(a) && (a.acceptance_state === 'pending' || a.acceptance_state === 'declined');
}

export function canSort(a: HandOver): boolean {
  return openAsset(a) && a.acceptance_state === 'declined';
}

export const stateAfter = (answer: ReceiptAnswer) =>
  answer === 'confirmed' ? 'accepted' : 'declined';
