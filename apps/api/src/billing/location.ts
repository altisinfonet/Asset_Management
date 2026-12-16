/**
 * Where the customer of a payment is located (0.8.3, founder decision 2026-12-16, ED-88 amendment, AUDIT B.113). Pure,
 * for the unit tests.
 *
 * Why: the billing country is typed by the customer. A supply of services is an export only when the recipient is
 * located outside India AND the payment is received in convertible foreign exchange (IGST Act s.2(6); CBIC circulars
 * 161/17/2021 and 202/14/2023 on the location of the recipient). Like the EU's VAT rules for digital services
 * (Implementing Regulation 282/2011 art. 24b: two non-contradictory pieces of evidence), the location is taken from the
 * evidence we hold, never from the typed country alone:
 *
 *  - the billing details' country (typed by the customer),
 *  - the country of the client IP address when the checkout started (an offline database, `ip-country.ts`),
 *  - the country of the card or payment method as the provider reports it after the payment (UPI is always Indian).
 *
 * The rule (in this order):
 *  (a) the card (or UPI) was issued in India: the customer is in India. GST applies. A payment in INR is the domestic
 *      supply it always was; a payment in another currency is REFUSED (refunded in full, no invoice kept): an Indian
 *      customer pays in rupees with GST.
 *  (b) the card was issued outside India: an export (as before 0.8.3; in INR the GST charged is refunded).
 *  (c) the provider did not say: in INR, India (nothing reported is Indian, as before). In another currency the billing
 *      country and the IP country decide; when either says India the customer is treated as in India (conservative for
 *      GST): the payment is refused like (a). Otherwise an export.
 *
 * Any disagreement between the pieces we have (billing country vs card, billing country vs IP when the card says
 * nothing) is a "location mismatch": recorded with the payment and counted for the founder, whatever the outcome.
 */

export const INDIA = 'IN';

/** What the provider reported about the card or payment method. */
export interface CardEvidence {
  /** Issued outside India (true), in India (false), not reported (null). */
  international: boolean | null;
  /** The issuing country when the provider names it (ISO 3166-1 alpha-2), else null. */
  country?: string | null;
  /** UPI AutoPay (always Indian). */
  upi?: boolean;
}

export interface LocationEvidence {
  currency: string;
  /** The billing details' country (typed), null without billing details. */
  billingCountry: string | null;
  /** The client address's country when the checkout started, null when unknown (no database, private address). */
  ipCountry: string | null;
  card: CardEvidence;
}

/** How the location was decided (stored with the payment and the invoice). */
export type LocationBasis =
  /** (a) a card issued in India, or UPI. */
  | 'card_india'
  /** (b) a card issued outside India. */
  | 'card_abroad'
  /** (c) no card country, INR: India as before. */
  | 'inr_unreported'
  /** (c) no card country, another currency: the billing and IP countries agree on outside India (or say nothing). */
  | 'billing_and_ip'
  /** (c) no card country, another currency: the billing or the IP country says India (conservative). */
  | 'billing_or_ip_india';

/** Why a payment was refused (the customer's message). */
export type LocationRefusal =
  /** The card (or UPI) was issued in India, the payment is not in INR. */
  | 'card_issued_in_india'
  /** No card country; the billing or IP country says India, the payment is not in INR. */
  | 'located_in_india';

export interface LocationDecision {
  location: 'india' | 'abroad';
  basis: LocationBasis;
  /** The evidence contradicts itself (recorded, counted on the operator console). */
  mismatch: boolean;
  /** The payment must not be kept: refunded in full, no invoice. */
  refusal: LocationRefusal | null;
  /** The card's country as recorded: the provider's, `IN` for an Indian card or UPI, null when not named. */
  cardCountry: string | null;
}

/** ISO alpha-2 (upper case) from what a provider or the IP database says; alpha-3 India is `IN`; else null. */
export function countryCode(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase();
  if (v === 'IND') return INDIA;
  return /^[A-Z]{2}$/.test(v) ? v : null;
}

/** Whether the card evidence says India (true), abroad (false), or nothing (null). */
export function cardInIndia(card: CardEvidence): boolean | null {
  if (card.upi) return true;
  const country = countryCode(card.country);
  if (country) return country === INDIA;
  if (card.international === true) return false;
  if (card.international === false) return true;
  return null;
}

export function decideLocation(e: LocationEvidence): LocationDecision {
  const billing = countryCode(e.billingCountry);
  const ip = countryCode(e.ipCountry);
  const inr = e.currency === 'INR';
  const cardIndia = cardInIndia(e.card);
  const named = countryCode(e.card.country);
  if (cardIndia === true) {
    return {
      location: 'india',
      basis: 'card_india',
      // a refused payment always counts; in INR only a typed country outside India contradicts the card
      mismatch: !inr || (billing !== null && billing !== INDIA),
      refusal: inr ? null : 'card_issued_in_india',
      cardCountry: INDIA,
    };
  }
  if (cardIndia === false) {
    return {
      location: 'abroad',
      basis: 'card_abroad',
      mismatch: billing === INDIA,
      refusal: null,
      cardCountry: named,
    };
  }
  // (c) the provider said nothing about the card
  const disagree = billing !== null && ip !== null && (billing === INDIA) !== (ip === INDIA);
  if (inr) {
    return {
      location: 'india',
      basis: 'inr_unreported',
      mismatch: disagree,
      refusal: null,
      cardCountry: null,
    };
  }
  if (billing === INDIA || ip === INDIA) {
    return {
      location: 'india',
      basis: 'billing_or_ip_india',
      // a refused payment always counts: the location contradicts the currency the customer chose by the billing country
      mismatch: true,
      refusal: 'located_in_india',
      cardCountry: null,
    };
  }
  return {
    location: 'abroad',
    basis: 'billing_and_ip',
    mismatch: false,
    refusal: null,
    cardCountry: null,
  };
}

/** The evidence as stored on the invoice (kept with it for the statutory period). */
export interface StoredLocationEvidence {
  billing_country: string | null;
  ip_country: string | null;
  card_country: string | null;
  card_international: boolean | null;
  location: 'india' | 'abroad';
  basis: LocationBasis;
  mismatch: boolean;
}

export function storedEvidence(e: LocationEvidence, d: LocationDecision): StoredLocationEvidence {
  return {
    billing_country: countryCode(e.billingCountry),
    ip_country: countryCode(e.ipCountry),
    card_country: d.cardCountry,
    card_international: e.card.upi ? false : e.card.international,
    location: d.location,
    basis: d.basis,
    mismatch: d.mismatch,
  };
}
