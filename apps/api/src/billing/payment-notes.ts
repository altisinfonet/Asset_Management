/**
 * The mark of a renewal debit that could no longer be stopped when the customer cancelled: refunded when it comes
 * (AUDIT B.102). Its own module because the organisation purge sets it too (AUDIT B.163, ED-112) and the retention
 * code must not import the payments engine.
 */
export const DEBIT_AFTER_CANCEL = 'Cancelled during the debit: refunded when it is debited.';
