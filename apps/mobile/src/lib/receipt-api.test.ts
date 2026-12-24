import { json, routedApi } from '@/test/routed';
import { confirmHere, receiptDetail, sendReceiptLink } from './receipt-api';

const detail = { assignment_id: 'as1', state: 'pending' };

describe('receipt calls (ED-109)', () => {
  const api = () => routedApi(() => json(200, detail));

  it('reads the confirmation of one hand-over', async () => {
    const f = api();
    await expect(receiptDetail(f.api, 'as1')).resolves.toMatchObject(detail);
    expect(f.calls[0]!.path).toBe('/v1/assignments/as1/receipt');
  });

  it('confirmHere sends the Idempotency-Key it is given, as the phone', async () => {
    const f = api();
    await confirmHere(f.api, 'as1', { answer: 'confirmed', typed_name: 'Asha' }, 'key-12345678');
    const [call] = f.calls;
    expect(call!.path).toBe('/v1/assignments/as1/receipt/confirm-here');
    expect(call!.headers.get('idempotency-key')).toBe('key-12345678');
    expect(call!.body).toEqual({ answer: 'confirmed', typed_name: 'Asha', device: 'phone' });
  });

  it('sendReceiptLink sends the key too', async () => {
    const f = api();
    await sendReceiptLink(f.api, 'as1', 'key-abcdefgh');
    expect(f.calls[0]!.path).toBe('/v1/assignments/as1/receipt/send-link');
    expect(f.calls[0]!.headers.get('idempotency-key')).toBe('key-abcdefgh');
  });
});
