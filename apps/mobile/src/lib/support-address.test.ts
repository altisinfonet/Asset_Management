import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { KEYS, type KeyValueStore } from './storage';
import { refreshSupportEmail, storedSupportEmail } from './support-address';

function memory(initial: Record<string, string> = {}): KeyValueStore {
  const items = new Map(Object.entries(initial));
  return {
    get: async (key) => items.get(key) ?? null,
    set: async (key, value) => void items.set(key, value),
    remove: async (key) => void items.delete(key),
  };
}
const answer = (body: unknown, status = 200) =>
  jest.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

/** ED-101: the operator's support address on the phone, offline too. */
describe('the support address', () => {
  it('is the product address until the server answered once, then the kept one', async () => {
    const store = memory();
    expect(await storedSupportEmail(store)).toBe(SUPPORT_EMAIL);
    const fetchFn = answer({ support_email: 'help@acme.example', logo: null, favicon: null });
    expect(await refreshSupportEmail('https://app.example', store, fetchFn)).toBe(
      'help@acme.example',
    );
    expect(fetchFn).toHaveBeenCalledWith(
      'https://app.example/v1/public/settings',
      expect.anything(),
    );
    expect(await storedSupportEmail(store)).toBe('help@acme.example');
  });

  it('keeps the last address when offline, on an old server, or with an answer that is no address', async () => {
    const store = memory({ [KEYS.supportEmail]: 'help@acme.example' });
    const offline = jest.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    for (const fetchFn of [
      offline,
      answer({}, 404),
      answer({ support_email: 'x@y.example?bcc=z' }),
    ]) {
      expect(await refreshSupportEmail('https://app.example', store, fetchFn)).toBeNull();
    }
    expect(await storedSupportEmail(store)).toBe('help@acme.example');
  });

  it('ignores a kept value that is no address', async () => {
    expect(await storedSupportEmail(memory({ [KEYS.supportEmail]: 'nothing' }))).toBe(
      SUPPORT_EMAIL,
    );
  });
});
