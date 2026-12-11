import { describe, expect, it } from 'vitest';
import { SUPPORT_EMAIL, SUPPORT_REFERENCE_PATTERN, supportRequestCreateSchema } from './support.js';

describe('Contact support (ED-83)', () => {
  it('accepts a category and a message of 10 to 5000 characters, trimmed', () => {
    expect(
      supportRequestCreateSchema.parse({ category: 'question', message: '  How do I print?  ' }),
    ).toEqual({ category: 'question', message: 'How do I print?' });
    expect(
      supportRequestCreateSchema.safeParse({ category: 'other', message: 'x'.repeat(5000) })
        .success,
    ).toBe(true);
  });

  it('refuses a short or long message, an unknown category and unknown fields', () => {
    for (const body of [
      { category: 'question', message: 'too short' },
      { category: 'question', message: `          abc` },
      { category: 'question', message: 'x'.repeat(5001) },
      { category: 'sales', message: 'A long enough message' },
      { category: 'question', message: 'A long enough message', email: 'a@b.example' },
    ]) {
      expect(supportRequestCreateSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('has one support address and a reference format', () => {
    expect(SUPPORT_EMAIL).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
    expect(SUPPORT_REFERENCE_PATTERN.test('SR-0H2K9TQZ')).toBe(true);
    expect(SUPPORT_REFERENCE_PATTERN.test('SR-0H2K9TQ')).toBe(false);
    expect(SUPPORT_REFERENCE_PATTERN.test('SR-0H2K9TQI')).toBe(false);
  });
});
