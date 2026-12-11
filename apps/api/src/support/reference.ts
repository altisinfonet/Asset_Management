/** Crockford base 32 (no I, L, O, U): what a person can read out on the phone without ambiguity. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The reference of a Contact support message (ED-83): `SR-` and eight Crockford base-32 characters made of the
 * last 40 bits of the message's id (a UUIDv7, whose last 62 bits are random), so it needs no counter and does not
 * reveal how many messages an organisation sent. Unique within the organisation (a unique index; a collision, about
 * one in a million million, fails the insert and the person sends again).
 */
export function supportReference(id: string): string {
  const hex = id.replace(/-/g, '').slice(-10);
  let value = BigInt(`0x${hex}`);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out = CROCKFORD[Number(value & 31n)]! + out;
    value >>= 5n;
  }
  return `SR-${out}`;
}
