import type { components } from '@axemtra/api-client';
import { getApi } from '@/lib/api';

/**
 * The receiver's e-mailed link (`/v1/receipt-links`, ED-109): public, the token is the only credential.
 * The page's address carries it, so neither call sends a `Referer` (the API logs request headers);
 * `/confirm-receipt` says the same for every other request of the page.
 */
export type ReceiptLink = components['schemas']['ReceiptLink'];
export type ReceiptLinkAnswerResult = components['schemas']['ReceiptLinkAnswerResult'];
export type ReceiptLinkAnswerBody = components['schemas']['ReceiptLinkAnswerRequest'];

const http = () => getApi().http;

export const receiptLinkApi = {
  async show(token: string): Promise<ReceiptLink> {
    const { data } = await http().GET('/v1/receipt-links/{token}', {
      params: { path: { token } },
      referrerPolicy: 'no-referrer',
    });
    return data as ReceiptLink;
  },
  async answer(body: ReceiptLinkAnswerBody): Promise<ReceiptLinkAnswerResult> {
    const { data } = await http().POST('/v1/receipt-links/answer', {
      body,
      referrerPolicy: 'no-referrer',
    });
    return data as ReceiptLinkAnswerResult;
  },
};
