import { describe, expect, it } from 'vitest';
import { legalUrl } from './legal';

describe('legalUrl (0.8.5, F-6)', () => {
  it('links the website page in the reader language when the website has it', () => {
    expect(legalUrl('terms', 'en', 'https://site.example')).toBe('https://site.example/terms/');
    expect(legalUrl('privacy', 'de', 'https://site.example')).toBe(
      'https://site.example/de/privacy/',
    );
    expect(legalUrl('privacy', 'ar-EG', 'https://site.example')).toBe(
      'https://site.example/ar/privacy/',
    );
    expect(legalUrl('terms', 'bn-IN', 'https://site.example')).toBe(
      'https://site.example/bn/terms/',
    );
    expect(legalUrl('terms', 'pt', 'https://site.example')).toBe('https://site.example/terms/');
  });
});
