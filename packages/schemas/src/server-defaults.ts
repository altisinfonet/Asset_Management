/**
 * Values the API's configuration defaults to (`apps/api/src/config/env.ts`) that the apps also state in their texts,
 * kept in one place so a sentence never repeats a number by hand. The API reads its environment; these are the
 * values of the Cloud, which the apps show.
 */

/** India's GST rate on our services, in basis points (1800 = 18 %): the default of `BILLING_GST_RATE_BP`. */
export const GST_RATE_BP = 1800;

/**
 * The largest renewal charged without the customer, in minor units of INR (RBI e-mandate limit of automatic debits,
 * INR 15,000): the default of `BILLING_AFA_LIMIT_MINOR`. A renewal above it waits for the customer's approval.
 */
export const INR_AUTO_DEBIT_LIMIT_MINOR = 1_500_000;

/** How many months the webhook delivery log keeps: the default of `WEBHOOK_DELIVERY_RETENTION_MONTHS`. */
export const WEBHOOK_DELIVERY_RETENTION_MONTHS = 3;
