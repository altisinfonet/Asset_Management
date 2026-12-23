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
