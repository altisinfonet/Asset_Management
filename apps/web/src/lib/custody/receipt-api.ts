import { getApi } from '@/lib/api';
import type { ReceiptConfirmation, ReceiptOnTheSpotRequest } from './receipt';

/** `/v1/assignments/{id}/receipt` (V1.1-6): read, confirm on this screen, send again, mark as sorted. */
const http = () => getApi().http;

export const receiptKeys = {
  all: ['receipt'] as const,
  detail: (assignmentId: string) => ['receipt', assignmentId] as const,
};

interface CallOptions {
  idempotencyKey: string;
}

const params = (id: string, options: CallOptions) => ({
  path: { id },
  header: { 'Idempotency-Key': options.idempotencyKey },
});

export const receiptApi = {
  async detail(id: string): Promise<ReceiptConfirmation> {
    const { data } = await http().GET('/v1/assignments/{id}/receipt', {
      params: { path: { id } },
    });
    return data as ReceiptConfirmation;
  },
  async confirmHere(
    id: string,
    body: ReceiptOnTheSpotRequest,
    options: CallOptions,
  ): Promise<ReceiptConfirmation> {
    const { data } = await http().POST('/v1/assignments/{id}/receipt/confirm-here', {
      params: params(id, options),
      body,
    });
    return data as ReceiptConfirmation;
  },
  async sendLink(id: string, options: CallOptions): Promise<ReceiptConfirmation> {
    const { data } = await http().POST('/v1/assignments/{id}/receipt/send-link', {
      params: params(id, options),
    });
    return data as ReceiptConfirmation;
  },
  async markSorted(id: string, options: CallOptions): Promise<ReceiptConfirmation> {
    const { data } = await http().POST('/v1/assignments/{id}/receipt/sorted', {
      params: params(id, options),
    });
    return data as ReceiptConfirmation;
  },
};
