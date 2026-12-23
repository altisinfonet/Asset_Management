import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../../auth/index.js';
import { IdentityDb } from '../../identity/index.js';
import { problem } from '../../platform/index.js';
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
import { type ReceiptAnswer, canAnswer, canSort, stateAfter } from './receipt-state.js';
import type { OnTheSpotBody } from './receipt.schemas.js';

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
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    private readonly identity: IdentityDb,
  ) {
    super(tenancy, audit, outbox);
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
        acceptance_comment: input.answer === 'not_right' ? (input.comment ?? null) : null,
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

  /** The hand-over's e-mailed links die: the identity pool, once the change is committed (ED-61). */
  private dropTokens(assignmentId: string): void {
    const tenantId = currentTenantContext()!.tenantId;
    afterTenantCommit(() =>
      this.identity.tx((itx) =>
        itx.receipt_token.deleteMany({
          where: { tenant_id: tenantId, assignment_id: assignmentId },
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
