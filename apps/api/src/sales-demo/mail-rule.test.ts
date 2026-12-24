import { describe, expect, it } from 'vitest';
import { salesDemoAllows } from './mail-rule.js';

describe('the mail rule of the sales demo organisation (ED-110)', () => {
  it('allows only the Owner’s own address, whatever the case and the spaces', () => {
    expect(salesDemoAllows('FOUNDER@Example.com ', 'founder@example.com')).toBe(true);
    expect(salesDemoAllows('ceo@prospect.com', 'founder@example.com')).toBe(false);
  });

  it('allows nothing when no Owner address is known', () => {
    expect(salesDemoAllows('a@b.c', null)).toBe(false);
  });
});
