import type { Logger } from '@nestjs/common';
import {
  bucketKey,
  type ClientInfo,
  type SecurityLogService,
  type ThrottleService,
} from '../../auth/index.js';
import { RECEIPT_TOKEN_KEEP_DAYS } from '../../config/receipt-token.js';
import { hashToken, type IdentityDb } from '../../identity/index.js';
import { organisationRegional } from '../../languages/index.js';
import { ApiProblem } from '../../platform/index.js';
import { asBytes, prismaCodeOf, sqlStateOf, tenantTimeZone, type Tx } from '../../tenancy/index.js';
import type { AssignmentRow } from '../assignments.js';
import { type ReceiptAnswer, canAnswer, stateAfter } from './receipt-state.js';
import type { ReceiptLinkAnswerBody } from './receipt.schemas.js';
import type { ReceiptAnswerInput } from './receipt.service.js';

/**
 * The receiver's e-mailed one-time link (V1.1-6, ED-109), built like the invitation and password-reset links: a random
 * token (`generateToken`, 256 bits) that only the mail carries; `identity.receipt_token` stores its SHA-256 with the
 * tenant and the hand-over, on the sign-in pool (ED-61), because the public page resolves it before the tenant is
 * known. The numbers are the reset link's: 60 failed lookups per address and 3 sends per receiver's address in a
 * throttle window (`AUTH_THROTTLE_WINDOW_MINUTES`).
 */
export const RECEIPT_LINK_TTL_DAYS = 14;
export const RECEIPT_SEND_MAX_PER_ADDRESS = 3;
export const RECEIPT_LINK_MAX_FAILURES_PER_IP = 60;

const DAY_MS = 86_400_000;

/** Send the link again, per receiver's address (a hash: the throttle table never holds an address). */
export const receiptSendBucket = (email: string): string =>
  `receipt-send:email:${bucketKey(email)}`;

/** Failed lookups of the public page, per client address. */
const lookupBucket = (client: ClientInfo): string => `receipt:ip:${client.ip ?? 'unknown'}`;

export type ReceiptLinkReason = 'expired' | 'used' | 'ended' | 'answered';

/** The public page of a link (`ReceiptLinkDto`): the hand-over without the receiver (no name, no address). */
export interface ReceiptLinkDto {
  organisation_name: string;
  language: string;
  locale: string;
  time_zone: string;
  asset: { asset_tag: string; name: string | null; model_name: string | null };
  handed_over_by: string | null;
  handed_over_at: string;
  expires_at: string;
}

export interface ReceiptLinkAnswerDto {
  answer: ReceiptAnswer;
  answered_at: string;
}

/**
 * Stores a new link of a hand-over on the sign-in pool, once the tenant transaction that mailed it has committed
 * (`afterTenantCommit`: the foreign key needs the committed hand-over): the hand-over's other unused links die (only
 * the newest works; a used one stays for the answer's replay), links expired more than
 * {@link RECEIPT_TOKEN_KEEP_DAYS} days ago go (every tenant), then the new one. A hand-over rolled back after the mail
 * was queued (a bulk item's savepoint: no mail goes out either) fails the foreign key (`23503`): logged, never thrown,
 * like any other failure here, because the hand-over itself is committed and the link can be sent again.
 */
export async function storeReceiptToken(
  identity: IdentityDb,
  logger: Pick<Logger, 'warn' | 'error'>,
  link: { tenantId: string; assignmentId: string; tokenHash: Buffer; expiresAt: Date },
): Promise<void> {
  try {
    await identity.tx(async (itx) => {
      await itx.receipt_token.deleteMany({
        where: { tenant_id: link.tenantId, assignment_id: link.assignmentId, used_at: null },
      });
      await itx.receipt_token.deleteMany({
        where: { expires_at: { lt: new Date(Date.now() - RECEIPT_TOKEN_KEEP_DAYS * DAY_MS) } },
      });
      await itx.receipt_token.create({
        data: {
          token_hash: asBytes(link.tokenHash),
          tenant_id: link.tenantId,
          assignment_id: link.assignmentId,
          expires_at: link.expiresAt,
        },
      });
    });
  } catch (err) {
    if (sqlStateOf(err) === '23503' || prismaCodeOf(err) === 'P2003') {
      logger.warn(`receipt link of hand-over ${link.assignmentId} not stored: it was rolled back`);
    } else {
      logger.error(`receipt link of hand-over ${link.assignmentId} not stored: ${String(err)}`);
    }
  }
}

/** What the pre-tenant resolution needs of the receipt service (passed in: no import cycle). */
export interface ReceiptLinkContext {
  identity: IdentityDb;
  throttle: ThrottleService;
  securityLog: SecurityLogService;
  /** A tenant transaction without an actor and without a location scope (the token names the tenant). */
  tenantTx<T>(tenantId: string, fn: (trx: Tx) => Promise<T>): Promise<T>;
  /** The hand-over under its asset's lock, read again once locked. */
  lock(trx: Tx, assignmentId: string): Promise<{ row: AssignmentRow; found: HandOverRow }>;
  /** Writes the answer as the system (`applyAnswer` with `SYSTEM_ACTOR`). */
  applyAnswer(trx: Tx, a: AssignmentRow, input: ReceiptAnswerInput): Promise<void>;
}

interface HandOverRow {
  id: string;
  asset_id: string | null;
  checked_out_at: Date;
  checked_out_by: string | null;
  checked_in_at: Date | null;
  acceptance_state: string;
  acceptance_sorted_at: Date | null;
  acceptance_answered_at: Date | null;
}

interface TokenRow {
  token_hash: Uint8Array;
  tenant_id: string;
  assignment_id: string;
  expires_at: Date;
  used_at: Date | null;
  answer: string | null;
}

const tokenInvalid = () =>
  new ApiProblem({ code: 'token-invalid', detail: 'The link is not valid.' });

const DETAIL: Record<ReceiptLinkReason, string> = {
  expired: 'This link has expired.',
  used: 'This link was already used.',
  ended: 'This hand-over has ended.',
  answered: 'This hand-over was already answered.',
};

const closed = (reason: ReceiptLinkReason, ask: string) =>
  new ApiProblem({
    code: 'receipt-link-closed',
    detail: `${DETAIL[reason]} Ask ${ask}.`,
    extensions: { reason, ask },
  });

/**
 * Why a link does not work (null: it does). `replay` when a POST repeats the answer the link already gave and the
 * hand-over still stands as it left it: the stored answer is the reply, nothing is written.
 */
function closure(
  token: TokenRow,
  a: HandOverRow,
  tenantActive: boolean,
  now: Date,
  answer?: ReceiptAnswer,
): ReceiptLinkReason | 'replay' | null {
  if (!tenantActive || a.checked_in_at !== null) return 'ended';
  if (token.used_at !== null) {
    const stands =
      token.answer !== null &&
      a.acceptance_state === stateAfter(token.answer as ReceiptAnswer) &&
      a.acceptance_sorted_at === null;
    if (!stands) return 'answered';
    return answer !== undefined && answer === token.answer ? 'replay' : 'used';
  }
  if (token.expires_at.getTime() <= now.getTime()) return 'expired';
  return canAnswer(a) ? null : 'answered';
}

/**
 * Throttle check, then the hash lookup on the sign-in pool. Only a failure counts: an unknown token adds one to the
 * client address's bucket and writes `receipt_link_invalid` to the security log (never the token).
 */
async function findToken(
  ctx: ReceiptLinkContext,
  token: string,
  client: ClientInfo,
): Promise<TokenRow> {
  const bucket = lookupBucket(client);
  const wait = await ctx.throttle.blockedFor(bucket, RECEIPT_LINK_MAX_FAILURES_PER_IP);
  if (wait > 0) {
    throw new ApiProblem({
      code: 'too-many-requests',
      detail: 'Too many attempts. Try again later.',
      headers: { 'Retry-After': String(wait) },
    });
  }
  const row = await ctx.identity.tx((itx) =>
    itx.receipt_token.findUnique({ where: { token_hash: asBytes(hashToken(token)) } }),
  );
  if (!row) {
    await ctx.throttle.hit(bucket);
    await ctx.securityLog.record({ eventType: 'receipt_link_invalid', client });
    throw tokenInvalid();
  }
  return row;
}

/** The hand-over of a token in its tenant, with who to ask about it (the staff member, else the organisation). */
async function handOverOf(trx: Tx, assignmentId: string) {
  const a = await trx.assignment.findUnique({ where: { id: assignmentId } });
  // RLS: only the token's own tenant is visible; the hand-over is gone with its links (cascade), so this is a race
  if (!a?.asset_id) throw tokenInvalid();
  const tenant = (await trx.tenant.findFirst({ select: { name: true, status: true } }))!;
  const staff = a.checked_out_by
    ? await trx.user_account.findUnique({
        where: { id: a.checked_out_by },
        select: { display_name: true },
      })
    : null;
  const staffName = staff?.display_name?.trim() || null;
  return {
    a,
    tenantName: tenant.name,
    tenantActive: tenant.status === 'active',
    staffName,
    ask: staffName ?? tenant.name,
  };
}

/** `GET /v1/receipt-links/{token}`: the page of a link. Reads only: opening a link never answers it. */
export async function receiptLinkPage(
  ctx: ReceiptLinkContext,
  token: string,
  client: ClientInfo,
): Promise<ReceiptLinkDto> {
  const row = await findToken(ctx, token, client);
  return ctx.tenantTx(row.tenant_id, async (trx) => {
    const h = await handOverOf(trx, row.assignment_id);
    const reason = closure(row, h.a, h.tenantActive, new Date());
    if (reason) throw closed(reason === 'replay' ? 'used' : reason, h.ask);
    const asset = (await trx.asset.findUnique({
      where: { id: h.a.asset_id! },
      select: { asset_tag: true, name: true, model_id: true },
    }))!;
    const model = asset.model_id
      ? await trx.asset_model.findUnique({ where: { id: asset.model_id }, select: { name: true } })
      : null;
    const regional = await organisationRegional(trx);
    return {
      organisation_name: h.tenantName,
      language: regional.language,
      locale: regional.locale,
      time_zone: await tenantTimeZone(trx),
      asset: { asset_tag: asset.asset_tag, name: asset.name, model_name: model?.name ?? null },
      handed_over_by: h.staffName,
      handed_over_at: h.a.checked_out_at.toISOString(),
      expires_at: row.expires_at.toISOString(),
    };
  });
}

/**
 * `POST /v1/receipt-links/answer`: the receiver's answer. Under the asset's lock (every custody change and answer
 * takes it) the token is read again and checked; the answer is written as the system (`via: 'email'`), THEN the token
 * is spent (`used_at`, `answer`) only while unused and unexpired. A spend that finds nothing to spend throws, so the
 * tenant transaction and the answer roll back: a failed write never leaves a used link without an answer. Repeating
 * the same answer replies with the stored one and writes nothing.
 */
export async function answerReceiptLink(
  ctx: ReceiptLinkContext,
  body: ReceiptLinkAnswerBody,
  client: ClientInfo,
): Promise<ReceiptLinkAnswerDto> {
  const found = await findToken(ctx, body.token, client);
  const hash = asBytes(hashToken(body.token));
  const readToken = () =>
    ctx.identity.tx((itx) => itx.receipt_token.findUnique({ where: { token_hash: hash } }));
  return ctx.tenantTx(found.tenant_id, async (trx) => {
    let a: AssignmentRow;
    try {
      ({ row: a } = await ctx.lock(trx, found.assignment_id));
    } catch (err) {
      // the hand-over went between the lookup and the lock (undone): the link with it, not the staff's message
      if (err instanceof ApiProblem && err.code === 'not-found') throw tokenInvalid();
      throw err;
    }
    const h = await handOverOf(trx, found.assignment_id);
    const token = await readToken();
    if (!token) throw tokenInvalid(); // deleted meanwhile (answered on the spot, sent again)
    const reason = closure(token, h.a, h.tenantActive, new Date(), body.answer);
    if (reason === 'replay') {
      return {
        answer: token.answer as ReceiptAnswer,
        answered_at: h.a.acceptance_answered_at!.toISOString(),
      };
    }
    if (reason) throw closed(reason, h.ask);
    await ctx.applyAnswer(trx, a, {
      answer: body.answer,
      via: 'email',
      ...(body.comment ? { comment: body.comment } : {}),
    });
    const spent = await ctx.identity.tx((itx) =>
      itx.receipt_token.updateMany({
        where: { token_hash: hash, used_at: null, expires_at: { gt: new Date() } },
        data: { used_at: new Date(), answer: body.answer },
      }),
    );
    if (spent.count === 0) {
      // nothing spent: the throw rolls the answer back. The lock serialises the spenders, so the token is gone (a
      // new link deleted it) or its time ran out meanwhile.
      const now = await readToken();
      if (!now) throw tokenInvalid();
      throw closed(now.used_at ? 'used' : 'expired', h.ask);
    }
    const after = (await trx.assignment.findUnique({
      where: { id: a.id },
      select: { acceptance_answered_at: true },
    }))!;
    return { answer: body.answer, answered_at: after.acceptance_answered_at!.toISOString() };
  });
}
