import { describe, expect, it } from 'vitest';
import { autoTagPrefix, DEFAULT_TAG_TEMPLATE, formatTag } from './tags';

describe('formatTag', () => {
  it('joins the template prefix, the category prefix and the padded counter', () => {
    expect(formatTag({ prefix: 'AT-', width: 5, use_category_prefix: true }, 'LAP-', 42)).toBe(
      'AT-LAP-00042',
    );
    expect(formatTag({ prefix: '', width: 3, use_category_prefix: false }, 'LAP-', 7)).toBe('007');
  });
});

describe('autoTagPrefix (AT-020)', () => {
  it('waits for the category when the prefix comes from it', () => {
    expect(autoTagPrefix(DEFAULT_TAG_TEMPLATE, undefined)).toEqual({ kind: 'from-category' });
    expect(autoTagPrefix({ ...DEFAULT_TAG_TEMPLATE, prefix: 'AT-' }, undefined)).toEqual({
      kind: 'from-category',
    });
  });

  it('names the whole prefix once it is known', () => {
    expect(autoTagPrefix(DEFAULT_TAG_TEMPLATE, { tag_prefix: 'LAP' })).toEqual({
      kind: 'prefix',
      prefix: 'LAP',
    });
    expect(
      autoTagPrefix({ prefix: 'AT-', width: 5, use_category_prefix: false }, undefined),
    ).toEqual({ kind: 'prefix', prefix: 'AT-' });
  });

  it('says nothing about a prefix when tags are plain numbers', () => {
    expect(autoTagPrefix(DEFAULT_TAG_TEMPLATE, { tag_prefix: null })).toEqual({ kind: 'none' });
    expect(
      autoTagPrefix({ prefix: '', width: 5, use_category_prefix: false }, { tag_prefix: 'LAP' }),
    ).toEqual({ kind: 'none' });
  });
});
