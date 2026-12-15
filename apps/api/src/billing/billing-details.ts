import {
  addressFormat,
  normaliseTaxId,
  postalCodeRequired,
  regionRequired,
  TAX_ID_TYPES,
  type TaxIdType,
} from '@assettracker/schemas';
import { z } from 'zod';
import { GST_STATE_CODES, gstinValid } from './gst.js';

/**
 * `PUT /v1/plan/billing-details` (ED-85; 0.8.0, ED-86: any country). The paying entity's legal name, address in its
 * country's shape, an optional tax ID with its kind, the invoice e-mail and the payer's mobile number.
 *
 *  - India: exactly as in ED-85. The state (`state_code`, or the same code as `region`) is required: it decides CGST +
 *    SGST or IGST; a GSTIN (`gstin`, or `tax_id_type` `in_gstin`) is checked (shape, check character, its state).
 *    The PIN code stays optional and unchecked.
 *  - Elsewhere: `region` is required and one of the country's list where it has one (US, CA, AU, BR, MX, JP: ISO
 *    3166-2 codes), else optional free text; the postal code is required and checked where the country's format is
 *    known (@assettracker/schemas ADDRESS_FORMATS), else optional; a tax ID of a kind of that country or `other`.
 *    Names and addresses may be in any script.
 * The result is normalised: what the engine stores (`gstin` for India's GSTIN, `tax_id_type`/`tax_id` otherwise).
 */
const COUNTRY = z.string().regex(/^[A-Z]{2}$/);
const PHONE = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{8,15}$/, 'a mobile number: digits, optionally with + and the country code');

export const billingDetailsSchema = z
  .object({
    legal_name: z.string().trim().min(1).max(200),
    address_line1: z.string().trim().min(1).max(200),
    address_line2: z.string().trim().max(200).nullish(),
    city: z.string().trim().min(1).max(100),
    postal_code: z.string().trim().max(20).nullish(),
    state_code: z.enum(GST_STATE_CODES as [string, ...string[]]).nullish(),
    // [ORG-INTL] ED-86: the state, province or region outside India (India: the GST state code, as `state_code`)
    region: z.string().trim().max(100).nullish(),
    country: COUNTRY.default('IN'),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine(gstinValid, 'Not a valid GSTIN (15 characters with the right check character).')
      .nullish(),
    // [ORG-INTL] ED-86: a tax ID with its kind (optional; `in_gstin` is the same as `gstin`)
    tax_id_type: z.enum(TAX_ID_TYPES).nullish(),
    tax_id: z.string().trim().max(60).nullish(),
    email: z.email().max(320).nullish(),
    phone: PHONE.nullish(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    const india = v.country === 'IN';
    const region = v.region?.trim() || null;
    if (india) {
      if (region && !GST_STATE_CODES.includes(region)) {
        issue('region', 'In India the region is the GST state code (two digits).');
      } else if (region && v.state_code && region !== v.state_code) {
        issue('region', 'Give the state once: `state_code` and `region` differ.');
      }
      if (!v.state_code && !region) issue('state_code', 'Choose the state (the place of supply).');
    } else {
      const format = addressFormat(v.country);
      if (format.regions) {
        if (!region) issue('region', `Choose the ${format.regionLabel}.`);
        else if (!(region.toUpperCase() in format.regions)) {
          issue('region', `Not a ${format.regionLabel} of this country (use its ISO 3166-2 code).`);
        }
      }
      const postal = v.postal_code?.trim() || null;
      if (postalCodeRequired(v.country) && !postal) {
        issue('postal_code', 'Enter the postal code: addresses in this country have one.');
      } else if (postal && format.postalPattern && !format.postalPattern.test(postal)) {
        issue(
          'postal_code',
          `Not a postal code of this country${format.postalExample ? ` (for example ${format.postalExample})` : ''}.`,
        );
      }
    }
    if (v.gstin && !india) issue('gstin', 'A GSTIN is for a customer in India.');
    const state = v.state_code ?? (india ? region : null);
    if (v.gstin && state && v.gstin.slice(0, 2) !== state) {
      issue('gstin', 'The GSTIN starts with another state code than the state chosen.');
    }
    if (!!v.tax_id_type !== !!v.tax_id?.trim()) {
      issue(v.tax_id_type ? 'tax_id' : 'tax_id_type', 'Give the tax ID together with its kind.');
    } else if (v.tax_id_type && v.tax_id) {
      const checked = normaliseTaxId(v.tax_id_type, v.tax_id, v.country);
      if ('problem' in checked) {
        issue(
          checked.problem === 'country' ? 'tax_id_type' : 'tax_id',
          checked.problem === 'country'
            ? 'This kind of tax ID is not for the country of the billing details.'
            : 'Not a valid tax ID of this kind.',
        );
      } else if (v.tax_id_type === 'in_gstin') {
        if (v.gstin && v.gstin !== checked.value)
          issue('tax_id', 'Give the GSTIN once: `gstin` and `tax_id` differ.');
        if (state && checked.value.slice(0, 2) !== state) {
          issue('tax_id', 'The GSTIN starts with another state code than the state chosen.');
        }
      } else if (v.gstin) {
        issue('tax_id', 'Give one tax ID: a GSTIN or another kind.');
      }
    }
  })
  .transform((v) => {
    const india = v.country === 'IN';
    const region = v.region?.trim() || null;
    const tax =
      v.tax_id_type && v.tax_id ? normaliseTaxId(v.tax_id_type, v.tax_id, v.country) : null;
    const taxValue = tax && 'value' in tax ? tax.value : null;
    const gstin = v.gstin ?? (v.tax_id_type === 'in_gstin' ? taxValue : null);
    const format = addressFormat(v.country);
    const postal = v.postal_code?.trim() || null;
    return {
      legal_name: v.legal_name,
      address_line1: v.address_line1,
      address_line2: v.address_line2 ?? null,
      city: v.city,
      postal_code: postal && format.postalPattern ? postal.toUpperCase() : postal,
      state_code: india ? (v.state_code ?? region) : (v.state_code ?? null),
      region: india ? null : regionRequired(v.country) && region ? region.toUpperCase() : region,
      country: v.country,
      gstin,
      tax_id_type: (v.tax_id_type && v.tax_id_type !== 'in_gstin'
        ? v.tax_id_type
        : null) as Exclude<TaxIdType, 'in_gstin'> | null,
      tax_id: v.tax_id_type && v.tax_id_type !== 'in_gstin' ? taxValue : null,
      email: v.email ?? null,
      phone: v.phone ?? null,
    };
  });
export type BillingDetailsBody = z.output<typeof billingDetailsSchema>;
