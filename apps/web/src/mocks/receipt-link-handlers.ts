import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '@axemtra/api-client';
import { problem } from './http';
import { readBody } from './registry-handlers';

/**
 * Mock of the public `/v1/receipt-links` (V1.1-6, ED-109), no session. One demo token per case; it
 * keeps no state, so `demo-open` can be answered again after a reload.
 *
 *   demo-open, demo-open-ar, demo-open-bn   open (English, Arabic and Bengali organisations)
 *   demo-expired, demo-used, demo-ended     410 `receipt-link-closed`
 *   anything else                           404 `token-invalid`
 */
type S = components['schemas'];

const open = (organisation_name: string, language: string, locale: string): S['ReceiptLink'] => ({
  organisation_name,
  language,
  locale,
  time_zone: 'Asia/Kolkata',
  asset: { asset_tag: 'LAP-00042', name: 'Field laptop', model_name: 'ThinkPad T14' },
  handed_over_by: 'Rahul Das',
  handed_over_at: '2026-12-20T09:30:00Z',
  expires_at: '2027-01-03T09:30:00Z',
});

const OPEN: Record<string, S['ReceiptLink']> = {
  'demo-open': open('Acme Corporation', 'en', 'en-IN'),
  'demo-open-ar': open('Acme Corporation', 'ar', 'ar-AE'),
  'demo-open-bn': open('Acme Corporation', 'bn', 'bn-IN'),
};

const CLOSED: Record<string, string> = {
  'demo-expired': 'expired',
  'demo-used': 'used',
  'demo-ended': 'ended',
};

/** Why a token takes no answer, or null. */
function refusal(token: string) {
  const reason = CLOSED[token];
  if (reason) {
    return problem(410, 'receipt-link-closed', 'Link no longer works', {
      extensions: { reason, ask: 'Rahul Das' },
    });
  }
  return OPEN[token] ? null : problem(404, 'token-invalid', 'Token invalid');
}

export const receiptLinkHandlers: HttpHandler[] = [
  http.get('/v1/receipt-links/:token', ({ params }) => {
    const token = String(params.token);
    return refusal(token) ?? HttpResponse.json(OPEN[token]);
  }),

  http.post('/v1/receipt-links/answer', async ({ request }) => {
    const body = (await readBody(request)) as S['ReceiptLinkAnswerRequest'] | null;
    return (
      refusal(body?.token ?? '') ??
      HttpResponse.json({ answer: body!.answer, answered_at: new Date().toISOString() })
    );
  }),
];
