/**
 * What the phone calls a scanned label before the server has answered (B.51). An Asset Tracker QR
 * label carries a 32-character label code, not the asset tag; offline the phone cannot look it up, so
 * the screens say "the scanned label" (or the tag, when an answer earlier in this session told it)
 * instead of showing the code. Typed tags and barcodes that are the tag itself stay as they are.
 */

import { t } from '@/i18n';

const LABEL_CODE = /^[0-9a-f]{32}$/i;

/**
 * What a label code is called while its tag is not known, in English. Kept for the code that compares a text
 * with it; text shown to people is `scannedLabel()` (the language of the moment). In English they are equal.
 */
export const SCANNED_LABEL = 'the scanned label';

/** What a label code is called while its tag is not known, in the person's language. */
export function scannedLabel(): string {
  return t('scan.label.scanned');
}

/** Whether `text` is what `scannedLabel()` says (in the person's language or in English). */
export function isScannedLabel(text: string): boolean {
  return text === scannedLabel() || text === SCANNED_LABEL;
}

/** Codes remembered (the most recent kept): one stocktake or a day at the desk fits many times. */
const LIMIT = 2000;

const known = new Map<string, string>();

/** An Asset Tracker label code (32 hexadecimal characters, what the QR label's URL ends with). */
export function isLabelCode(code: string): boolean {
  return LABEL_CODE.test(code.trim());
}

const keyOf = (code: string) => code.trim().toLowerCase();

/** An answer named the asset of this label code: later offline scans of it show the tag. */
export function rememberLabel(
  code: string | null | undefined,
  tag: string | null | undefined,
): void {
  if (!code || !tag || !isLabelCode(code)) return;
  const key = keyOf(code);
  known.delete(key);
  known.set(key, tag);
  if (known.size > LIMIT) {
    const oldest = known.keys().next().value;
    if (oldest !== undefined) known.delete(oldest);
  }
}

/** The tag of this label code, if an answer in this session told it. */
export function knownTag(code: string): string | null {
  return isLabelCode(code) ? (known.get(keyOf(code)) ?? null) : null;
}

/** The scanned code as the screens show it: the tag if known, "the scanned label", or the code as is. */
export function shownCode(code: string): string {
  if (!isLabelCode(code)) return code;
  return knownTag(code) ?? scannedLabel();
}

/** At the start of a sentence: "The scanned label …" (a tag or a typed code is left as it is). */
export function sentenceStart(name: string): string {
  return isScannedLabel(name) ? t('scan.label.scannedStart') : name;
}

/** Sign-out and "Use another server": nothing of the last sign-in stays. Also for tests. */
export function forgetLabels(): void {
  known.clear();
}
