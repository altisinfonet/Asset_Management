import { CLOUD_API_URL, configuredServerUrl } from './config';

describe('configuredServerUrl (plan decision 32: one Cloud address, built in)', () => {
  it('is the Cloud address unless EXPO_PUBLIC_API_URL says otherwise', () => {
    expect(CLOUD_API_URL).toMatch(/^https:\/\//);
    expect(configuredServerUrl(undefined, false)).toBe(CLOUD_API_URL);
    expect(configuredServerUrl('  ', true)).toBe(CLOUD_API_URL);
  });

  it('takes a development address from EXPO_PUBLIC_API_URL, normalised', () => {
    expect(configuredServerUrl('http://192.168.1.101:3001/', true)).toBe(
      'http://192.168.1.101:3001',
    );
    expect(configuredServerUrl('staging.example.org/v1', false)).toBe(
      'https://staging.example.org',
    );
  });

  it('ignores plain http:// in a release build and an unusable value', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(configuredServerUrl('http://192.168.1.101:3001', false)).toBe(CLOUD_API_URL);
    expect(configuredServerUrl('ftp://x.example', true)).toBe(CLOUD_API_URL);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
