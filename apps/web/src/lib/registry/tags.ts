export interface TagTemplate {
  prefix: string;
  width: number;
  use_category_prefix: boolean;
}

/** The numbering template a tenant starts with (same defaults as the API). */
export const DEFAULT_TAG_TEMPLATE: TagTemplate = {
  prefix: '',
  width: 5,
  use_category_prefix: true,
};

/**
 * The generated tag for counter `n`: template prefix, then the category prefix (when the template
 * asks for it), then the zero-padded counter (`AT-LAP-00042`). Mirrors the API's `formatAssetTag`.
 */
export function formatTag(
  template: TagTemplate,
  categoryPrefix: string | null | undefined,
  n: number,
): string {
  const category = template.use_category_prefix ? (categoryPrefix ?? '') : '';
  return `${template.prefix}${category}${String(n).padStart(template.width, '0')}`;
}

/**
 * What the asset form says about the prefix of the next generated tag (AT-020): the whole prefix,
 * that it follows the category still to be chosen, or nothing when tags are plain numbers.
 */
export type AutoTagPrefix =
  { kind: 'prefix'; prefix: string } | { kind: 'from-category' } | { kind: 'none' };

export function autoTagPrefix(
  saved: Partial<TagTemplate> | undefined,
  category: { tag_prefix?: string | null } | undefined,
): AutoTagPrefix {
  const template = {
    prefix: saved?.prefix ?? DEFAULT_TAG_TEMPLATE.prefix,
    use_category_prefix: saved?.use_category_prefix ?? DEFAULT_TAG_TEMPLATE.use_category_prefix,
  };
  if (template.use_category_prefix && !category) return { kind: 'from-category' };
  const own = template.use_category_prefix ? (category?.tag_prefix ?? '') : '';
  const prefix = `${template.prefix}${own}`;
  return prefix ? { kind: 'prefix', prefix } : { kind: 'none' };
}
