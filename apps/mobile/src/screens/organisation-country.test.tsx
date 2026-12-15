import { organisationSubtitle } from './MeScreen';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

const me = (country?: string) => ({ tenant: { name: 'Acme School', country } }) as never;

describe("Me: the organisation's country (ED-86)", () => {
  it('shows the country next to the name, by name where the engine knows it, else its code', () => {
    const text = organisationSubtitle(me('IN'));
    expect(text === 'Acme School · India' || text === 'Acme School · IN').toBe(true);
    // a server from before 0.8.0 sends no country: the name alone
    expect(organisationSubtitle(me())).toBe('Acme School');
    expect(organisationSubtitle(null)).toBeNull();
  });
});
