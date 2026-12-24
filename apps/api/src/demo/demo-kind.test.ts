import { describe, expect, it } from 'vitest';
import { demoKindOf, isSalesDemoSettings, salesDemoOwnerOf } from './demo-kind.js';

describe('demo kind (ED-110)', () => {
  it('reads the mark of each kind of demo organisation', () => {
    expect(demoKindOf({ sales_demo: true })).toBe('sales_demo');
    expect(demoKindOf({ app_review: true })).toBe('app_review');
    expect(isSalesDemoSettings({ sales_demo: true })).toBe(true);
    expect(isSalesDemoSettings({ app_review: true })).toBe(false);
  });

  it('App Review wins when both marks are set', () => {
    expect(demoKindOf({ app_review: true, sales_demo: true })).toBe('app_review');
  });

  it('only the boolean true is a mark', () => {
    for (const settings of [{ sales_demo: 'true' }, { sales_demo: 1 }, {}, null, undefined, 'x']) {
      expect(demoKindOf(settings)).toBeNull();
      expect(isSalesDemoSettings(settings)).toBe(false);
    }
  });

  it("gives the Owner's user id only when it is a UUID", () => {
    const id = '0198f0a2-7b1c-7c3e-9a4d-1f2e3d4c5b6a';
    expect(salesDemoOwnerOf({ sales_demo_owner: id })).toBe(id);
    for (const settings of [{ sales_demo_owner: 'x' }, { sales_demo_owner: 7 }, {}, null]) {
      expect(salesDemoOwnerOf(settings)).toBeNull();
    }
  });
});
