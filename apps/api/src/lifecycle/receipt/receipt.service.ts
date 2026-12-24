import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  SecurityLogService,
  ThrottleService,
  type AuthContext,
  type ClientInfo,
} from '../../auth/index.js';
import { IdentityDb, generateToken, hashToken } from '../../identity/index.js';
import { ApiProblem, problem } from '../../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../../ports/index.js';
import { RegistryBase, SYSTEM_ACTOR, lockAsset, writeAssetHistory } from '../../registry/index.js';
import {
  TenancyService,
  afterTenantCommit,
  assetInScope,
  currentTenantContext,
  type Tx,
} from '../../tenancy/index.js';
import { type AssignmentRow, loadAssignment } from '../assignments.js';
import {
  RECEIPT_LINK_TTL_DAYS,
  RECEIPT_SEND_MAX_PER_ADDRESS,
  type ReceiptLinkAnswerDto,
  type ReceiptLinkContext,
  type ReceiptLinkDto,
  answerReceiptLink,
  receiptLinkPage,
  receiptSendBucket,
  storeReceiptToken,
} from './receipt-links.js';
import { ReceiptMailer } from './receipt-mailer.js';
import { type ReceiptAnswer, canAnswer, canSort, stateAfter } from './receipt-state.js';
import type { OnTheSpotBody, ReceiptLinkAnswerBody } from './receipt.schemas.js';

export interface ReceiptConfirmationDto {
  assignment_id: string;
  asset_id: string;
  asset: { asset_tag: string; name: string | null; model_name: string | null };
  person_id: string | null;
  person_name: string | null;
  checked_out_at: string;
  checked_out_by: { id: string; name: string } | null;
  state: 'pending' | 'accepted' | 'declined';
  answered_at: string | null;
  via: 'email' | 'on_the_spot' | null;
  device: 'web' | 'phone' | null;
  typed_name: string | null;
  staff_user: { id: string; name: string } | null;
  comment: string | null;
  sorted_at: string | null;
  sorted_by: { id: string; name: string } | null;
  link_sent_at: string | null;
  can_send_link: boolean;
}

export interface ReceiptAnswerInput {
  answer: ReceiptAnswer;
  via: 'email' | 'on_the_spot';
  device?: 'web' | 'phone';
  typedName?: string;
  staffUserId?: string;
  comment?: string;
}

const NOT_FOUND = 'Hand-over not found.';

/** Why a hand-over takes no answer (or cannot be sorted), as the `409` says it. */
function refusal(a: {
  checked_in_at: Date | null;
  acceptance_state: string;
  acceptance_sorted_at: Date | null;
}): string {
  if (a.checked_in_at) return 'This hand-over has ended.';
  if (a.acceptance_state === 'not_required')
    return 'Confirmation was not asked for this hand-over.';
  if (a.acceptance_sorted_at) return 'This report was already marked as sorted.';
  if (a.acceptance_state === 'accepted') return 'This hand-over is already confirmed.';
  return 'This hand-over was not reported as not right.';
}

/**
 * The receiver's confirmation of a hand-over (V1.1-6, ED-109). Nothing here changes the asset row,
 * so its ETag (and the undo of the check-out) stays valid.
 */
@Injectable()
export class ReceiptService extends RegistryBase {
  private readonly logger = new Logger(ReceiptService.name);
  private readonly links: ReceiptLinkContext;

  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    private readonly identity: IdentityDb,
    private readonly throttle: ThrottleService,
    securityLog: SecurityLogService,
    private readonly mailer: ReceiptMailer,
  ) {
    super(tenancy, audit, outbox);
    this.links = {
      identity,
      throttle,
      securityLog,
      tenantTx: (tenantId, fn) => this.tenancy.withTenantTx({ tenantId, locationScope: null }, fn),
      lock: (trx, assignmentId) => this.lock(trx, assignmentId),
      applyAnswer: (trx, a, input) => this.applyAnswer(trx, SYSTEM_ACTOR, a, input),
    };
  }

  // ------------------------------------------------------------------------- the e-mailed link

  /**
   * Mails the receiver a new one-time link to confirm the hand-over: `'no-email'` (nothing written) when the person
   * has no address. Otherwise, in the caller's tenant transaction, the hand-over records when the link was sent and
   * the mail is queued; once that transaction commits, the token is stored and the hand-over's older unused links die
   * ({@link storeReceiptToken}). The raw token goes into the mail only.
   */
  async sendLink(trx: Tx, auth: AuthContext, a: AssignmentRow): Promise<'sent' | 'no-email'> {
    const receiver = await this.receiver(trx, a);
    if (!receiver.email) return 'no-email';
    const token = generateToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RECEIPT_LINK_TTL_DAYS * 86_400_000);
    await trx.assignment.update({ where: { id: a.id }, data: { acceptance_link_sent_at: now } });
    const asset = (await trx.asset.findUnique({
      where: { id: a.asset_id! },
      select: { asset_tag: true, name: true },
    }))!;
    const tenant = (await trx.tenant.findFirst({ select: { name: true } }))!;
    const staff = a.checked_out_by
      ? await trx.user_account.findUnique({
          where: { id: a.checked_out_by },
          select: { display_name: true },
        })
      : null;
    await this.mailer.receiptRequest({
      to: receiver.email,
      tenantName: tenant.name,
      handedOverBy: staff?.display_name?.trim() || tenant.name,
      assetTag: asset.asset_tag,
      assetName: asset.name,
      handedOverAt: a.checked_out_at,
      token,
      expiresAt,
    });
    const link = {
      tenantId: auth.tenantId,
      assignmentId: a.id,
      tokenHash: hashToken(token),
      expiresAt,
    };
    afterTenantCommit(() => storeReceiptToken(this.identity, this.logger, link));
    return 'sent';
  }

  /**
   * After a check-out that asks for confirmation: the link to a waiting hand-over, in the check-out's transaction.
   * Not throttled: bounded by the check-outs themselves.
   */
  async onHandOver(trx: Tx, auth: AuthContext, assignmentId: string): Promise<void> {
    const a = await loadAssignment(trx, assignmentId);
    if (!a?.asset_id || a.checked_in_at || a.acceptance_state !== 'pending') return;
    await this.sendLink(trx, auth, a);
  }

  /** Send the link again (staff): a new link, the old one stops working; at most 3 per address in a window. */
  async sendAgain(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto> {
    return this.tx(auth, async (trx) => {
      const { row, found } = await this.lock(trx, assignmentId);
      if (!canAnswer(found)) throw problem.conflict(refusal(found));
      const receiver = await this.receiver(trx, row);
      if (!receiver.email) {
        throw problem.conflict(
          `${receiver.name ?? 'The receiver'} has no e-mail address. Add one on their page, or let them confirm on this screen.`,
        );
      }
      const ticket = await this.throttle.attempt([
        { bucket: receiptSendBucket(receiver.email), max: RECEIPT_SEND_MAX_PER_ADDRESS },
      ]);
      if (!ticket.ok) {
        throw new ApiProblem({
          code: 'too-many-requests',
          detail: 'The link was sent to this address too often. Try again later.',
          headers: { 'Retry-After': String(ticket.wait) },
        });
      }
      try {
        await this.sendLink(trx, auth, row);
        await this.record(trx, {
          entity: 'assignment',
          verb: 'receipt_link_sent',
          id: row.id,
          version: row.version,
          refs: { assetId: row.asset_id, personId: row.person_id },
        });
      } catch (err) {
        await ticket.refund();
        throw err;
      }
      return this.dto(trx, assignmentId);
    });
  }

  /** `GET /v1/receipt-links/{token}` (public): see {@link receiptLinkPage}. */
  linkPage(token: string, client: ClientInfo): Promise<ReceiptLinkDto> {
    return receiptLinkPage(this.links, token, client);
  }

  /** `POST /v1/receipt-links/answer` (public): see {@link answerReceiptLink}. */
  answerLink(body: ReceiptLinkAnswerBody, client: ClientInfo): Promise<ReceiptLinkAnswerDto> {
    return answerReceiptLink(this.links, body, client);
  }

  /** The receiver of a hand-over: a person's name and address (trimmed; null when none). */
  private async receiver(
    trx: Tx,
    a: Pick<AssignmentRow, 'person_id'>,
  ): Promise<{ name: string | null; email: string | null }> {
    if (!a.person_id) return { name: null, email: null };
    const person = await trx.person.findUnique({
      where: { id: a.person_id },
      select: { display_name: true, email: true },
    });
    return { name: person?.display_name ?? null, email: person?.email?.trim() || null };
  }

  async detail(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto> {
    return this.tx(auth, async (trx) => {
      const found = await trx.assignment.findUnique({ where: { id: assignmentId } });
      if (!found?.asset_id || !(await assetInScope(trx, found.asset_id))) {
        throw problem.notFound(NOT_FOUND);
      }
      if (found.acceptance_state === 'not_required') throw problem.conflict(refusal(found));
      return this.dto(trx, assignmentId);
    });
  }

  async answerOnTheSpot(
    auth: AuthContext,
    assignmentId: string,
    body: OnTheSpotBody,
  ): Promise<ReceiptConfirmationDto> {
    return this.tx(auth, async (trx) => {
      const { row, found } = await this.lock(trx, assignmentId);
      if (!canAnswer(found)) throw problem.conflict(refusal(found));
      await this.applyAnswer(trx, auth, row, {
        answer: body.answer,
        via: 'on_the_spot',
        device: body.device,
        typedName: body.typed_name,
        staffUserId: auth.userId,
        ...(body.comment ? { comment: body.comment } : {}),
      });
      return this.dto(trx, assignmentId);
    });
  }

  async markSorted(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto> {
    return this.tx(auth, async (trx) => {
      const { row, found } = await this.lock(trx, assignmentId);
      if (!canSort(found)) throw problem.conflict(refusal(found));
      await trx.assignment.update({
        where: { id: row.id },
        data: {
          acceptance_sorted_at: new Date(),
          acceptance_sorted_by: auth.userId,
          version: { increment: 1 },
        },
      });
      await writeAssetHistory(trx, auth, {
        assetId: found.asset_id!,
        eventType: 'receipt_sorted',
        assignmentId: row.id,
        payload: { assignment_id: row.id },
      });
      await this.record(trx, {
        entity: 'assignment',
        verb: 'receipt_sorted',
        id: row.id,
        version: row.version + 1,
        refs: { assetId: row.asset_id, personId: row.person_id, checkedOutBy: row.checked_out_by },
      });
      this.dropTokens(row.id);
      return this.dto(trx, assignmentId);
    });
  }

  /**
   * Writes an answer, on the screen or from the e-mailed link. The caller holds the asset lock and
   * has checked {@link canAnswer}. The typed name and the words stay on the assignment only
   * (personal data): history, audit and outbox carry how it was answered.
   */
  async applyAnswer(
    trx: Tx,
    actor: AuthContext | typeof SYSTEM_ACTOR,
    a: AssignmentRow,
    input: ReceiptAnswerInput,
  ): Promise<void> {
    const state = stateAfter(input.answer);
    const verb = input.answer === 'confirmed' ? 'receipt_confirmed' : 'receipt_reported';
    const how = { via: input.via, ...(input.device ? { device: input.device } : {}) };
    await trx.assignment.update({
      where: { id: a.id },
      data: {
        acceptance_state: state,
        acceptance_answered_at: new Date(),
        acceptance_via: input.via,
        acceptance_device: input.device ?? null,
        acceptance_typed_name: input.typedName ?? null,
        acceptance_staff_user_id: input.staffUserId ?? null,
        // only a report writes words; a later confirmation keeps them (founder, 2026-12-24)
        ...(input.answer === 'not_right' ? { acceptance_comment: input.comment ?? null } : {}),
        version: { increment: 1 },
      },
    });
    await writeAssetHistory(trx, actor, {
      assetId: a.asset_id!,
      eventType: verb,
      assignmentId: a.id,
      payload: { assignment_id: a.id, ...how },
    });
    await this.record(trx, {
      entity: 'assignment',
      verb,
      id: a.id,
      version: a.version + 1,
      before: { acceptance_state: a.acceptance_state },
      after: { acceptance_state: state },
      meta: how,
      refs: { assetId: a.asset_id, personId: a.person_id, checkedOutBy: a.checked_out_by },
    });
    this.dropTokens(a.id);
  }

  /**
   * The hand-over under its asset's lock (the order every custody change takes), read again once
   * locked. `404` for anything that is not an asset's hand-over inside the caller's location scope.
   */
  private async lock(trx: Tx, assignmentId: string) {
    const before = await loadAssignment(trx, assignmentId);
    if (!before?.asset_id || !(await lockAsset(trx, before.asset_id))) {
      throw problem.notFound(NOT_FOUND);
    }
    const row = (await loadAssignment(trx, assignmentId))!;
    const found = (await trx.assignment.findUnique({ where: { id: assignmentId } }))!;
    return { row, found };
  }

  /**
   * The hand-over's unused e-mailed links die: the identity pool, once the change is committed (ED-61). A link that
   * was used stays (until 30 days after it expired, `RECEIPT_TOKEN_KEEP_DAYS`): its answer replies to a repeat
   * of the same answer, and it says "used" or "answered" instead of "not valid".
   */
  private dropTokens(assignmentId: string): void {
    const tenantId = currentTenantContext()!.tenantId;
    afterTenantCommit(() =>
      this.identity.tx((itx) =>
        itx.receipt_token.deleteMany({
          where: { tenant_id: tenantId, assignment_id: assignmentId, used_at: null },
        }),
      ),
    );
  }

  private async dto(trx: Tx, assignmentId: string): Promise<ReceiptConfirmationDto> {
    const a = (await trx.assignment.findUnique({ where: { id: assignmentId } }))!;
    const asset = (await trx.asset.findUnique({
      where: { id: a.asset_id! },
      select: { asset_tag: true, name: true, model_id: true },
    }))!;
    const model = asset.model_id
      ? await trx.asset_model.findUnique({ where: { id: asset.model_id }, select: { name: true } })
      : null;
    const person = a.person_id
      ? await trx.person.findUnique({
          where: { id: a.person_id },
          select: { display_name: true, email: true },
        })
      : null;
    const userIds = [a.checked_out_by, a.acceptance_staff_user_id, a.acceptance_sorted_by];
    const users = await trx.user_account.findMany({
      where: { id: { in: userIds.filter((id): id is string => id !== null) } },
      select: { id: true, display_name: true },
    });
    const user = (id: string | null) => {
      const found = users.find((u) => u.id === id);
      return found ? { id: found.id, name: found.display_name } : null;
    };
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      assignment_id: a.id,
      asset_id: a.asset_id!,
      asset: { asset_tag: asset.asset_tag, name: asset.name, model_name: model?.name ?? null },
      person_id: a.person_id,
      person_name: person?.display_name ?? null,
      checked_out_at: a.checked_out_at.toISOString(),
      checked_out_by: user(a.checked_out_by),
      state: a.acceptance_state as ReceiptConfirmationDto['state'],
      answered_at: iso(a.acceptance_answered_at),
      via: a.acceptance_via as ReceiptConfirmationDto['via'],
      device: a.acceptance_device as ReceiptConfirmationDto['device'],
      typed_name: a.acceptance_typed_name,
      staff_user: user(a.acceptance_staff_user_id),
      comment: a.acceptance_comment,
      sorted_at: iso(a.acceptance_sorted_at),
      sorted_by: user(a.acceptance_sorted_by),
      link_sent_at: iso(a.acceptance_link_sent_at),
      can_send_link: Boolean(person?.email?.trim()) && canAnswer(a),
    };
  }
}
