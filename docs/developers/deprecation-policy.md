# Deprecation policy

How we change the API without breaking your integration (ED-76).

## The promise

1. **The version is in the path.** Everything is under `/v1`. Inside `/v1` we only make changes that a well-written
   client does not notice.
2. **Something you use is never removed or changed without warning.** Before we remove an operation, a parameter or
   a field, or change what it means, we **deprecate** it first, and it keeps working for **at least 6 months** after
   the announcement.
3. **Security fixes are the only exception.** If keeping an old behaviour would put data at risk, we may change it
   sooner. We say so in the changelog and tell the administrators of every organisation that used it.

## What counts as compatible (no warning needed)

- New operations, new optional parameters, new optional request fields.
- New fields in answers.
- New problem codes, new enum values (a new event type, a new status).
- New headers, new webhook event types.
- Better error texts (`title`, `detail`): they are for people, not for code.

So your client must: **ignore fields it does not know**, branch on the problem `code` it knows and fall back to the
HTTP status, and accept enum values it has not seen.

## What counts as breaking (deprecation needed)

- Removing or renaming an operation, a parameter or a field.
- Making an optional parameter or field required.
- Changing the type or meaning of a field, or the status code of a success.
- Making a permission stricter for an existing operation (except as a security fix).

## How a deprecation is announced

- The operation, parameter or schema property gets `deprecated: true` in the contract, with the date it was
  deprecated and the earliest removal date in its description, and what to use instead.
- It is listed in the [API changelog](changelog.md) under the release that deprecated it.
- The release notes ([`../VERSION.md`](../VERSION.md)) mention it.
- Where possible, the answers of a deprecated operation carry a `Deprecation` header (RFC 9745) and, once the date is
  fixed, a `Sunset` header (RFC 8594) with the removal date.
- Organisations whose API keys called it in the last 90 days are told by email.

After 6 months, and only then, the next release may remove it. A new major version (`/v2`) is introduced only when a
change cannot be made compatibly; `/v1` then keeps working for at least 6 months next to it.

## While the product is in beta

The product is at version `0.x` (beta). This policy applies from the 0.5.5 release on. The promise was 12 months; on
2026-12-10 it became **6 months**. The first deprecation is the `approval_requested` field (0.6.7, 2026-12-11; removed not before 2027-06-11; see the [changelog](changelog.md)).

One exception is on record: two operations released in 0.6.1 on 2026-12-09, `POST /v1/signup/approval-request` and
`POST /v1/auth/new-organisation/approval-request`, were **removed at once** in 0.6.2 (they now answer `404`), without a
deprecation period. They were one day old, no one outside the web app called them (the Cloud beta is not live yet), and
the product decision they served was reversed. Anything released to partners follows the 6 months.
