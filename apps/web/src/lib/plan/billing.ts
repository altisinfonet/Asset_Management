/**
 * The billing details of our invoices (ED-85; any country since 0.8.0, ED-86). The GST states (place of supply) are
 * the shared list of `@assettracker/schemas`, the one the API checks against (it refuses any other state code); the
 * other countries' address shapes and tax IDs are there too (`addressFormat`, `normaliseTaxId`).
 */
export { GST_STATES } from '@assettracker/schemas';

/** A GSTIN's shape (the API also checks the check character). */
export const GSTIN_SHAPE = /^[0-9]{2}[A-Z0-9]{13}$/;

/** The payer's mobile number as the API accepts it. */
export const PHONE_SHAPE = /^\+?[0-9]{8,15}$/;
