import { intlLocale } from '@assettracker/schemas';

/** A unit of file size `Intl.NumberFormat` knows (ECMA-402 sanctioned units). */
export type ByteUnit = 'byte' | 'kilobyte' | 'megabyte' | 'gigabyte';

/**
 * A size in the reader's regional format, with the unit written the way that format writes it: "1.5 MB" in English,
 * "1,5 MB" in German, "1,5 Mo" in French. `value` is already in `unit`; at most `fractionDigits` decimals.
 */
export function formatByteUnit(
  value: number,
  unit: ByteUnit,
  locale = 'en',
  fractionDigits = 1,
): string {
  const options: Intl.NumberFormatOptions = {
    style: 'unit',
    unit,
    // "512 bytes" (the short form is "512 byte" in English); "1.5 kB", "2 MB" for the others
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: fractionDigits,
  };
  try {
    return new Intl.NumberFormat(intlLocale(locale), options).format(value);
  } catch {
    return new Intl.NumberFormat('en', options).format(value);
  }
}
