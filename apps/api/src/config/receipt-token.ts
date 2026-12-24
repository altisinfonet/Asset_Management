/**
 * ED-109: days a confirmation link's row is kept after it expired. Not configurable. Here, in a module without
 * imports, because both the receipt links and the daily retention job read it (neither may import the other).
 */
export const RECEIPT_TOKEN_KEEP_DAYS = 30;
