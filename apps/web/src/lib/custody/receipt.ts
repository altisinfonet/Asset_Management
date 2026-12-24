import type { components } from '@axemtra/api-client';
import type { CustodySettings } from '@/lib/loaners/api';

/** The receiver's confirmation of a hand-over (V1.1-6): whom to ask and what became of it. */
export type ReceiptConfirmation = components['schemas']['ReceiptConfirmation'];
export type ReceiptOnTheSpotRequest = components['schemas']['ReceiptOnTheSpotRequest'];

/** Whether the organisation asks for an asset of this category (the API's rule). Unknown = no. */
export function asksConfirmation(
  settings: CustodySettings | undefined,
  categoryId: string | null,
): boolean {
  const setting = settings?.receiver_confirmation;
  if (!setting) return false;
  if (setting.mode === 'always') return true;
  return (
    setting.mode === 'categories' &&
    categoryId !== null &&
    setting.category_ids.includes(categoryId)
  );
}

export type ReceiptView = 'waiting' | 'confirmed' | 'reported' | 'sorted';

export function receiptView(detail: ReceiptConfirmation): ReceiptView {
  if (detail.sorted_at) return 'sorted';
  if (detail.state === 'accepted') return 'confirmed';
  return detail.state === 'declined' ? 'reported' : 'waiting';
}
