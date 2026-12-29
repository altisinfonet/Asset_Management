import fr from './locales/fr.json' with { type: 'json' };

import hi from './locales/hi.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import ar from './locales/ar.json' with { type: 'json' };
import bn from './locales/bn.json' with { type: 'json' };

/**
 * ED-87: the texts of our GST tax invoice and credit note PDFs, a catalogue per language like the mails'
 * (`mail/i18n.ts`). English is the only one for now; a missing key falls back to English. A new language is a new
 * catalogue in {@link INVOICE_CATALOGUES}, no code change. (The PDF embeds Noto Sans, Noto Sans Devanagari (0.8.1) and
 * Noto Sans Arabic (0.8.2), pdf-fonts.ts: Hindi prints; Arabic is laid out right to left on a mirrored page, waiting for
 * its catalogue; see docs/engineering/translations.md.)
 */
import es from './locales/es.json' with { type: 'json' };

export type InvoiceCatalogue = Record<string, string>;

export const en: InvoiceCatalogue = {
  'title.invoice': 'TAX INVOICE',
  'title.credit': 'CREDIT NOTE',
  'meta.invoice': 'Tax invoice {number}',
  'meta.credit': 'Credit note {number}',
  original: 'Original for recipient',
  gstin: 'GSTIN: {gstin}',
  'gstin.unset': 'not set',
  'gstin.unregistered': 'Unregistered',
  cin: 'CIN: {cin}',
  state: 'State: {name} ({code})',
  country: 'Country: {country}',
  'number.invoice': 'Invoice number: {number}',
  'number.credit': 'Credit note number: {number}',
  issued: 'Date of issue: {day}',
  'place-of-supply': 'Place of supply: {place}',
  'reverse-charge': 'Reverse charge: No',
  'bill-to': 'Bill to',
  line: '{description}  (SAC {sac})',
  cgst: 'CGST @ {rate}%',
  sgst: 'SGST @ {rate}%',
  igst: 'IGST @ {rate}%',
  'igst.export': 'IGST @ 0% (export of services under LUT, without payment of IGST)',
  'igst.export-paid': 'IGST @ {rate}% (export of services with payment of IGST)',
  'total.invoice': 'Total',
  'total.credit': 'Total credited',
  'foreign-tax':
    "Tax of the customer's country, calculated and collected through Stripe Tax: {label}",
  'total.charged': 'Total charged',
  'note.invoice': 'Paid online. This is a computer-generated invoice.',
  'note.credit': 'Issued for a refund of the payment of the original invoice.',
  for: 'For {supplier}',
  signatory: 'Authorised signatory',
};

/** Language code -> catalogue. */
export const INVOICE_CATALOGUES: Record<string, InvoiceCatalogue> = { en, es, fr, hi, de, ar, bn };

/** The invoice texts in `language` (falls back to English key by key, then to the key itself). */
export function invoiceTexts(
  language: string | null | undefined,
): (key: string, vars?: Record<string, string | number>) => string {
  const catalogue = INVOICE_CATALOGUES[(language ?? 'en').toLowerCase()] ?? en;
  return (key, vars = {}) =>
    (catalogue[key] ?? en[key] ?? key).replace(/\{(\w+)\}/g, (_m, name: string) =>
      vars[name] === undefined ? '' : String(vars[name]),
    );
}
