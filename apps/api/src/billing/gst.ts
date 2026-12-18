/**
 * GST rules of our invoices (ED-85). Pure, for the unit tests.
 *
 *  - Place of supply (IGST Act s.12(2), services to a recipient in India): the recipient's state when its address is
 *    on record (the billing details), else the supplier's state. A recipient outside India: an export of services
 *    (zero-rated; invoiced without tax under a Letter of Undertaking, founder question 6).
 *  - Same state as the supplier: CGST + SGST, half the rate each; another state: IGST at the full rate.
 *  - Amounts are whole minor units (paise). The tax is rounded once on the total; CGST takes the lower half, SGST the
 *    rest, so the two always add up to the tax charged.
 *  - Numbers: one series per kind and financial year (April to March, rule 46: unique, consecutive, at most 16
 *    characters, letters, digits, "-" and "/"): `AT/2627/00001`.
 */

/** GST state and union-territory codes (the first two digits of a GSTIN). */
export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

export const GST_STATE_CODES = Object.keys(GST_STATES);

/** A GSTIN's shape: state code, PAN (5 letters, 4 digits, 1 letter), entity number, Z, check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Whether a GSTIN is well formed and its check character (the last one, mod-36 Luhn) is right. */
export function gstinValid(gstin: string): boolean {
  if (!GSTIN_PATTERN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36];
  return gstin[14] === check;
}

export type SupplyType = 'intra_state' | 'inter_state' | 'export';

export interface TaxSplit {
  supplyType: SupplyType;
  /** The place of supply as printed ("West Bengal (19)", "Outside India"). */
  placeOfSupply: string;
  cgst: number;
  sgst: number;
  igst: number;
  /** The rate applied, basis points (0 for an export). */
  rateBp: number;
}

/** Where the service is supplied and how the tax splits. */
export function supplyOf(
  customer: { country: string | null; stateCode: string | null },
  supplierStateCode: string | null,
): { supplyType: SupplyType; stateCode: string | null; placeOfSupply: string } {
  if (customer.country && customer.country !== 'IN') {
    return { supplyType: 'export', stateCode: null, placeOfSupply: 'Outside India' };
  }
  const state = customer.stateCode ?? supplierStateCode;
  const name = state ? `${GST_STATES[state] ?? 'State'} (${state})` : 'India';
  // without the supplier's state on record nothing is "the same state": IGST (founder sets BILLING_SUPPLIER_STATE_CODE)
  const intra = state !== null && supplierStateCode !== null && state === supplierStateCode;
  return {
    supplyType: intra ? 'intra_state' : 'inter_state',
    stateCode: state,
    placeOfSupply: name,
  };
}

/**
 * The supply of a PAYMENT (founder decision 2026-12-15, AUDIT B.102): the billing country a customer types proves
 * nothing, the payment does. A payment is an export (no GST) only when the provider reports the payer's card or account
 * as issued outside India (`international: true`), or when it is not in INR (India's providers take other currencies
 * from foreign cards only). An Indian card or UPI (or a provider that says nothing) always pays GST: CGST + SGST when
 * the billing details' GST state is the supplier's, else IGST; a billing address outside India has no GST state, so
 * IGST with India as the place of supply. Without billing details: the supplier's state, as before.
 *
 * 0.8.3 (ED-88 amendment): a payment not in INR that the location evidence places in India (an Indian card or UPI;
 * no card country and the billing or IP country says India) never reaches an invoice: it is refused and refunded in
 * full first (`decideLocation`, location.ts; `markPaid`).
 */
export function supplyForPayment(
  customer: { country: string | null; stateCode: string | null },
  supplierStateCode: string | null,
  payment: { currency: string; international?: boolean | null | undefined },
): { supplyType: SupplyType; stateCode: string | null; placeOfSupply: string } {
  if (payment.international === true || payment.currency !== 'INR') {
    return { supplyType: 'export', stateCode: null, placeOfSupply: 'Outside India' };
  }
  if (customer.country && customer.country !== 'IN') {
    return { supplyType: 'inter_state', stateCode: null, placeOfSupply: 'India' };
  }
  return supplyOf({ country: 'IN', stateCode: customer.stateCode }, supplierStateCode);
}

/** The tax on a taxable amount (minor units) at `rateBp` (1800 = 18 %); 0 for an export. */
export function taxOn(taxable: number, rateBp: number, supplyType: SupplyType): number {
  if (supplyType === 'export') return 0;
  return Math.round((taxable * rateBp) / 10_000);
}

/** Splits a tax already charged into CGST + SGST (same state) or IGST. */
export function splitTax(
  tax: number,
  rateBp: number,
  supply: { supplyType: SupplyType; placeOfSupply: string },
): TaxSplit {
  if (supply.supplyType === 'export' || tax === 0) {
    return {
      ...supply,
      cgst: 0,
      sgst: 0,
      igst: 0,
      rateBp: supply.supplyType === 'export' ? 0 : rateBp,
    };
  }
  if (supply.supplyType === 'intra_state') {
    const cgst = Math.floor(tax / 2);
    return { ...supply, cgst, sgst: tax - cgst, igst: 0, rateBp };
  }
  return { ...supply, cgst: 0, sgst: 0, igst: tax, rateBp };
}

/**
 * An export of services without a Letter of Undertaking (ED-99, `BILLING_EXPORT_UNDER_LUT=false`): IGST is paid on
 * it, taken out of the price the customer paid (which does not change): taxable + IGST = paid.
 */
export function exportWithIgst(paid: number, rateBp: number): { taxable: number; igst: number } {
  const taxable = Math.round((paid * 10_000) / (10_000 + rateBp));
  return { taxable, igst: paid - taxable };
}

/** The Indian financial year of a day (April to March), as `2026-27`. */
export function financialYear(day: Date): string {
  // the day in India (UTC+05:30, no daylight saving)
  const ist = new Date(day.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The day of an issue in India, `YYYY-MM-DD`. */
export function indianDay(day: Date): string {
  return new Date(day.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** An invoice or credit-note number: `AT/2627/00001` (16 characters at most with a prefix of up to 4). */
export function documentNumber(prefix: string, fy: string, sequence: number): string {
  const short = `${fy.slice(2, 4)}${fy.slice(5, 7)}`;
  return `${prefix}/${short}/${String(sequence).padStart(5, '0')}`;
}

/** Minor units as printed on the invoice: `INR 4,128.82`. */
export function money(amount: number, currency: string): string {
  const major = Math.floor(Math.abs(amount) / 100);
  const minor = Math.abs(amount) % 100;
  const grouped =
    currency === 'INR'
      ? major.toString().replace(/(\d)(?=(\d\d)+\d$)/g, '$1,')
      : major.toLocaleString('en-GB');
  return `${amount < 0 ? '-' : ''}${currency} ${grouped}.${String(minor).padStart(2, '0')}`;
}
