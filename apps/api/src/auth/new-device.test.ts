import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deviceCookieFrom } from './auth-context.js';
import { browserAndSystem, deviceKeyOf } from './new-device.service.js';

describe('deviceKeyOf', () => {
  it('is a stable 64-hex key that differs per kind', () => {
    const id = randomUUID();
    const browser = deviceKeyOf('browser', id);
    expect(browser).toMatch(/^[0-9a-f]{64}$/);
    expect(deviceKeyOf('browser', id)).toBe(browser);
    expect(deviceKeyOf('mobile', id)).not.toBe(browser);
  });
});

describe('browserAndSystem', () => {
  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Chrome',
      'Windows',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
      'Edge',
      'Windows',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      'Safari',
      'macOS',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      'Safari',
      'iOS',
    ],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox', 'Linux'],
    [
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
      'Chrome',
      'Android',
    ],
  ])('%s', (ua, browser, os) => {
    expect(browserAndSystem(ua)).toEqual({ browser, os });
  });
  it('returns nulls for an unknown agent', () => {
    expect(browserAndSystem('curl/8.0')).toEqual({ browser: null, os: null });
    expect(browserAndSystem(null)).toEqual({ browser: null, os: null });
  });
});

describe('deviceCookieFrom', () => {
  const value = randomUUID().replace(/-/g, '') + 'ab';
  it('reads the secure and the development cookie', () => {
    expect(deviceCookieFrom(`at_session=x; __Host-at_device=${value}`)).toBe(value);
    expect(deviceCookieFrom(`at_device=${value}`)).toBe(value);
  });
  it('ignores a malformed or missing cookie', () => {
    expect(deviceCookieFrom('at_device=short')).toBeNull();
    expect(deviceCookieFrom('at_device=not;valid')).toBeNull();
    expect(deviceCookieFrom(undefined)).toBeNull();
  });
});
