import { z } from 'zod';

/** `POST /v1/assignments/{id}/receipt/confirm-here`: the receiver answers on the staff member's screen. */
export const onTheSpotSchema = z.strictObject({
  answer: z.enum(['confirmed', 'not_right']),
  typed_name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((v) => !/\p{Cc}/u.test(v), 'must not contain control characters'),
  comment: z.string().trim().max(500).optional(),
  device: z.enum(['web', 'phone']),
});
export type OnTheSpotBody = z.output<typeof onTheSpotSchema>;

/** The token of an e-mailed link (`generateToken`: 43 characters; the reset and invitation links' bounds). */
export const receiptLinkToken = z.string().min(16).max(256);

/** `POST /v1/receipt-links/answer`: the receiver's answer on the page of an e-mailed link (no login). */
export const receiptLinkAnswerSchema = z.strictObject({
  token: receiptLinkToken,
  answer: z.enum(['confirmed', 'not_right']),
  comment: z.string().trim().max(500).optional(),
});
export type ReceiptLinkAnswerBody = z.output<typeof receiptLinkAnswerSchema>;
