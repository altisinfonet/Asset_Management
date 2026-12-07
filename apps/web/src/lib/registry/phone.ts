/**
 * A loose check of a typed phone number (AT-022): digits with the usual separators (spaces, `+`, `-`,
 * `.`, `/`, brackets) and an optional extension (`ext 12`, `x12`, `#12`), at least three digits. It
 * stops a slip such as "abc" in the people form; it does not judge a country's numbering plan. The
 * API keeps the phone as free text (an import may carry "ext." notes), so this is the form's rule only.
 */
export function looksLikePhone(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  const core = text.replace(/\s*(?:ext\.?|x|#)\s*\d+$/i, '');
  return /^\+?[\d\s().\-/]+$/.test(core) && (core.match(/\d/g) ?? []).length >= 3;
}
