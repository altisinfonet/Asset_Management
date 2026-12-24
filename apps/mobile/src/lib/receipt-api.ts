import type { components, TypedClient } from '@axemtra/api-client';
import { REQUEST_TIMEOUT_MS, withTimeout } from './custody-api';

/**
 * The receiver's confirmation of a hand-over (ED-109): `/v1/assignments/{id}/receipt`. Live calls, never
 * queued in the outbox: an answer needs the receiver in front of the phone.
 */
export type ReceiptConfirmation = components['schemas']['ReceiptConfirmation'];
export type ReceiptAnswer = components['schemas']['ReceiptOnTheSpotRequest']['answer'];

export interface ReceiptAnswerBody {
  answer: ReceiptAnswer;
  typed_name: string;
  comment?: string;
}

export async function receiptDetail(
  api: TypedClient,
  assignmentId: string,
): Promise<ReceiptConfirmation> {
  const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.GET('/v1/assignments/{id}/receipt', { params: { path: { id: assignmentId } }, signal }),
  );
  return data as ReceiptConfirmation;
}

/** The receiver's answer on this phone; `key` is reused when the same answer is sent again. */
export async function confirmHere(
  api: TypedClient,
  assignmentId: string,
  body: ReceiptAnswerBody,
  key: string,
): Promise<ReceiptConfirmation> {
  const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.POST('/v1/assignments/{id}/receipt/confirm-here', {
      params: { path: { id: assignmentId }, header: { 'Idempotency-Key': key } },
      body: { ...body, device: 'phone' },
      signal,
    }),
  );
  return data as ReceiptConfirmation;
}

export async function sendReceiptLink(
  api: TypedClient,
  assignmentId: string,
  key: string,
): Promise<ReceiptConfirmation> {
  const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.POST('/v1/assignments/{id}/receipt/send-link', {
      params: { path: { id: assignmentId }, header: { 'Idempotency-Key': key } },
      signal,
    }),
  );
  return data as ReceiptConfirmation;
}
