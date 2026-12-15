import { ApiError, type components } from '@assettracker/api-client';
import { i18n, t } from '@/i18n';
import { NetworkError } from './auth-client';
import { can } from './home';
import { OFFLINE_TEXT, problemOf } from './problem';

/**
 * The stocktake on the phone (M3-STK-02, wireframe MOB-06): the rules and words of the list, the
 * session and the finish, kept apart from the screens so they are unit tested. The server decides what a
 * scan is (found, unexpected, unknown; a second scan is a `duplicate` that changes nothing) and keeps the
 * counts; the phone shows them and remembers only what the person chose for each unexpected item.
 */

export type Stocktake = components['schemas']['Stocktake'];
export type StocktakeItem = components['schemas']['StocktakeItem'];
export type StocktakeCounts = components['schemas']['StocktakeCounts'];
export type StocktakeVariance = components['schemas']['StocktakeVariance'];
export type ScanResult = components['schemas']['StocktakeScanResult'];
export type MarkResult = components['schemas']['StocktakeMarkResult'];
export type CompleteResult = components['schemas']['StocktakeCompleteResult'];
export type CompleteBody = components['schemas']['StocktakeCompleteRequest'];

/** The session's lists (the counters switch between them). */
export type ListKey = 'pending' | 'found' | 'missing' | 'unexpected';

/** Which item results each list shows (`unexpected` lists the unknown codes as well). */
export const LIST_RESULTS: Record<ListKey, Array<StocktakeItem['result']>> = {
  pending: ['pending'],
  found: ['found'],
  missing: ['missing'],
  unexpected: ['unexpected', 'unknown'],
};

/**
 * What the person chose for an unexpected item (the sheet): **Move** it to the stocktake's place,
 * **Check in here** (a checked-out asset found here: checked in at the stocktake's place, ED-54),
 * **Ignore** it (it stays registered where it is), or **Flag** it (flagged for review on the server at
 * once; the completion leaves it as it is and it stays flagged, to be decided on the web).
 */
export type Decision = 'move' | 'check_in' | 'ignore' | 'flag';

export const DECISIONS: readonly Decision[] = ['move', 'check_in', 'ignore', 'flag'];

/** Why an unexpected asset is unexpected (ED-54), as the server reads it from the asset now. */
export type UnexpectedReason = NonNullable<StocktakeItem['unexpected_reason']>;

export interface Decided {
  action: Decision;
  /** For the finish summary and the list ("AT-00911: move"). */
  tag: string | null;
  /**
   * Why the item was unexpected when the choice was made (since ED-54; absent in a choice remembered by
   * an older app). Submit never sends a Move for a `checked_out` or `in_place` one.
   */
  reason?: UnexpectedReason | null;
}

export const EMPTY_COUNTS: StocktakeCounts = {
  expected: 0,
  found: 0,
  missing: 0,
  pending: 0,
  unexpected: 0,
  unknown: 0,
  misplaced: 0,
  checked_out: 0,
  flagged: 0,
  needs_attention: 0,
};

/** Still being counted (`open` until the first count, then `in_progress`). */
export function isOpen(s: Pick<Stocktake, 'status'>): boolean {
  return s.status === 'open' || s.status === 'in_progress';
}

/** Found and missing of the expected set, as the server rounds it (down; 100 when nothing is expected). */
export function progressOf(counts: StocktakeCounts): number {
  if (counts.expected === 0) return 100;
  return Math.floor(((counts.found + counts.missing) * 100) / counts.expected);
}

/** "34 of 55 found". */
export function foundLine(counts: StocktakeCounts): string {
  const { formatNumber } = i18n();
  return t('stocktakes.progress.found', {
    found: formatNumber(counts.found),
    expected: formatNumber(counts.expected),
  });
}

/** What the place or filter of a stocktake is ("Library and below", "Chromebooks", "Laptops in Gym"). */
export function scopeLine(s: Stocktake): string {
  const parts: string[] = [];
  if (s.saved_view_name) parts.push(t('stocktakes.scope.filter', { name: s.saved_view_name }));
  else if (s.saved_view_id) parts.push(t('stocktakes.scope.savedFilter'));
  if (s.category_name) parts.push(s.category_name);
  if (s.location_name)
    parts.push(
      s.include_sublocations
        ? t('stocktakes.scope.below', { place: s.location_name })
        : s.location_name,
    );
  return parts.join(' · ');
}

/** The list row's right-hand side: "62%" while open, "Done" or "Cancelled" after. */
export function statusLabel(s: Stocktake): string {
  if (s.status === 'completed') return t('stocktakes.progress.done');
  if (s.status === 'cancelled') return t('stocktakes.progress.cancelled');
  return t('stocktakes.progress.percent', { percent: s.progress_percent });
}

/** The name of a scanned item: its tag, else the code as scanned. */
export function itemLabel(item: Pick<StocktakeItem, 'asset_tag' | 'code'>): string {
  return item.asset_tag ?? item.code ?? t('stocktakes.unknownCode');
}

export type Feedback = 'success' | 'warning' | 'error';

/** The haptic of a scan's answer: a new find succeeds, a repeat or an unexpected one warns, unknown errs. */
export function scanFeedback(result: Pick<ScanResult, 'outcome' | 'duplicate'>): Feedback {
  if (result.outcome === 'unknown') return 'error';
  if (result.outcome === 'found' && !result.duplicate) return 'success';
  return 'warning';
}

/** The word after "Last: AT-00501": Found, Already counted, Unexpected, Unknown. */
export function outcomeWord(result: Pick<ScanResult, 'outcome' | 'duplicate'>): string {
  if (result.outcome === 'found') {
    return t(result.duplicate ? 'stocktakes.outcome.alreadyCounted' : 'stocktakes.outcome.found');
  }
  if (result.outcome === 'unexpected') return t('stocktakes.outcome.unexpected');
  return t('stocktakes.outcome.unknown');
}

/** The sentence said with a scan's answer (announced to screen readers). */
export function scanText(result: ScanResult): string {
  const label = itemLabel(result.item);
  switch (result.outcome) {
    case 'found':
      return result.duplicate
        ? t('stocktakes.scanText.foundAgain', { label })
        : t('stocktakes.scanText.found', { label });
    case 'unexpected': {
      const where = result.item.expected_location_name;
      if (result.duplicate) return t('stocktakes.scanText.unexpectedAgain', { label });
      if (result.item.unexpected_reason === 'checked_out') return checkedOutQuestion(result.item);
      if (result.item.unexpected_reason === 'in_place') return unexpectedQuestion(result.item);
      return where
        ? t('stocktakes.scanText.elsewhere', { label, place: where })
        : t('stocktakes.scanText.noPlace', { label });
    }
    default:
      return result.duplicate
        ? t('stocktakes.scanText.unknownAgain', { label })
        : t('stocktakes.scanText.unknownNew', { label });
  }
}

/** Who holds a checked-out asset, in words ("Julie Dahl"; "someone" when the name is not known). */
export function holderOf(item: Pick<StocktakeItem, 'checked_out'>): string {
  const c = item.checked_out;
  if (c?.holder_name) return c.holder_name;
  if (c?.holder_type === 'location') return t('stocktakes.holder.anotherPlace');
  if (c?.holder_type === 'asset') return t('stocktakes.holder.anotherAsset');
  return t('stocktakes.holder.someone');
}

/** "MOB00019 is checked out to Julie Dahl, but it was found here." */
export function checkedOutQuestion(item: StocktakeItem): string {
  return t('stocktakes.question.checkedOut', { label: itemLabel(item), holder: holderOf(item) });
}

/**
 * The unexpected sheet's question: "AT-00911 is registered in Gym." (elsewhere), "AT-1 is registered
 * in Shelf A, inside this place." (in place), or the checked-out sentence.
 */
export function unexpectedQuestion(item: StocktakeItem): string {
  const label = itemLabel(item);
  if (item.unexpected_reason === 'checked_out') return checkedOutQuestion(item);
  if (item.unexpected_reason === 'in_place') {
    return item.expected_location_name
      ? t('stocktakes.question.inPlace', { label, place: item.expected_location_name })
      : t('stocktakes.question.inPlaceNoName', { label });
  }
  return item.expected_location_name
    ? t('stocktakes.question.elsewhere', { label, place: item.expected_location_name })
    : t('stocktakes.question.noPlace', { label });
}

/** The Last: line's words after a checked-out asset ("checked out to Julie Dahl, found here"). */
export function lastDetail(result: Pick<ScanResult, 'outcome' | 'item'>): string | null {
  if (result.outcome !== 'unexpected' || result.item.unexpected_reason !== 'checked_out')
    return null;
  return t('stocktakes.lastDetail', { holder: holderOf(result.item) });
}

/**
 * The choices for an unexpected item by why it is unexpected (ED-54): a checked-out one is checked in
 * here, never moved; one registered inside the counted place is never moved to it; one registered
 * elsewhere (or of an older answer without a reason) may be moved here.
 */
export function decisionsFor(reason: UnexpectedReason | null | undefined): Decision[] {
  if (reason === 'checked_out') return ['check_in', 'ignore', 'flag'];
  if (reason === 'in_place') return ['ignore', 'flag'];
  return ['move', 'ignore', 'flag'];
}

/** May this choice be made (and sent) for an item unexpected for this reason? */
export function decisionAllowed(
  action: Decision,
  reason: UnexpectedReason | null | undefined,
): boolean {
  return decisionsFor(reason).includes(action);
}

/** May this person resolve by changing assets (mark lost, move)? The server says 403 otherwise. */
export function canChangeAssets(permissions: readonly string[]): boolean {
  return can(permissions, 'asset:update');
}

/** **Move to <place>** is offered: the person may change assets and the stocktake has a place. */
export function canMove(
  permissions: readonly string[],
  s: Pick<Stocktake, 'location_id'>,
): boolean {
  return canChangeAssets(permissions) && !!s.location_id;
}

/** May this person check assets in (`asset:checkin`, for **Check in here**)? */
export function canCheckInAssets(permissions: readonly string[]): boolean {
  return can(permissions, 'asset:checkin');
}

/**
 * **Check in here**: enabled when the person may check assets in and the stocktake has a place (the
 * place it is checked in at); else disabled with the reason (said with the button).
 */
export function checkInState(
  permissions: readonly string[],
  s: Pick<Stocktake, 'location_id'>,
): { enabled: boolean; reason: string | null } {
  if (!canCheckInAssets(permissions)) {
    return { enabled: false, reason: t('stocktakes.checkIn.noRole') };
  }
  if (!s.location_id) {
    return { enabled: false, reason: t('stocktakes.checkIn.noPlace') };
  }
  return { enabled: true, reason: null };
}

/** Expected assets not found when it completes: marked missing ones and those nobody counted. */
export function missingAtFinish(counts: StocktakeCounts): number {
  return counts.missing + counts.pending;
}

export interface FinishChoices {
  /** Mark every missing (or never counted) expected asset as lost. */
  markLost: boolean;
  decisions: Record<string, Decided>;
  note?: string;
}

/**
 * The body of `POST /complete` (Submit). The missing assets: `mark_lost` only when chosen (and the
 * person may change assets), else `ignore`. The unexpected ones: `ignore` by default; each **Move**,
 * **Check in here** and **Ignore** of the sheet is sent as that item's resolution (Move only when
 * allowed and never for a checked-out or in-place item; Check in here only with `asset:checkin` and a
 * place); a **Flag** sends nothing for the item (it stays where it is registered and stays flagged on
 * the server, for someone to decide on the web). `reasons` are the items' reasons read at the finish,
 * for choices remembered without one.
 */
export function completeBody(
  choices: FinishChoices,
  permissions: readonly string[],
  s: Pick<Stocktake, 'location_id'>,
  reasons: Record<string, UnexpectedReason | null> = {},
): CompleteBody {
  const moving = canMove(permissions, s);
  const checkingIn = checkInState(permissions, s).enabled;
  const resolutions: NonNullable<CompleteBody['resolutions']> = [];
  for (const [itemId, d] of Object.entries(choices.decisions)) {
    const reason = d.reason ?? reasons[itemId];
    if (!decisionAllowed(d.action, reason)) continue;
    if (d.action === 'move' && moving) resolutions.push({ item_id: itemId, action: 'move' });
    else if (d.action === 'check_in' && checkingIn)
      resolutions.push({ item_id: itemId, action: 'check_in' });
    else if (d.action === 'ignore') resolutions.push({ item_id: itemId, action: 'ignore' });
  }
  resolutions.sort((a, b) => a.item_id.localeCompare(b.item_id));
  return {
    missing_action: choices.markLost && canChangeAssets(permissions) ? 'mark_lost' : 'ignore',
    unexpected_action: 'ignore',
    resolutions,
    ...(choices.note?.trim() ? { note: choices.note.trim() } : {}),
  };
}

/** The finish summary's decision counts. */
export function decisionCounts(decisions: Record<string, Decided>): Record<Decision, number> {
  const out: Record<Decision, number> = { move: 0, check_in: 0, ignore: 0, flag: 0 };
  for (const d of Object.values(decisions)) if (d.action in out) out[d.action] += 1;
  return out;
}

/** What Submit did, in one sentence. */
export function completedText(result: CompleteResult): string {
  const { applied, failed, ignored } = result.summary;
  const values = {
    applied: t('stocktakes.completed.applied', { count: applied }),
    ignored: t('stocktakes.completed.ignored', { count: ignored }),
  };
  return failed > 0
    ? t('stocktakes.completed.summaryFailed', {
        ...values,
        failed: t('stocktakes.completed.failed', { count: failed }),
      })
    : t('stocktakes.completed.summary', values);
}

type ProblemName =
  | 'generic'
  | 'closed'
  | 'inFlight'
  | 'keyReuse'
  | 'notExpected'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'changed'
  | 'invalid'
  | 'tooMany';

/** The words of a stocktake request the server refused (or that got no answer). */
export function explainStocktakeFailure(err: unknown): {
  title: string;
  body: string;
  conflict?: boolean;
} {
  if (err instanceof NetworkError) return OFFLINE_TEXT;
  const notice = (name: ProblemName, body?: string, conflict?: boolean) => ({
    title: t(`stocktakes.problems.${name}.title`),
    body: body ?? t(`stocktakes.problems.${name}.body`),
    ...(conflict ? { conflict } : {}),
  });
  if (!(err instanceof ApiError)) return notice('generic');
  const p = problemOf(err)!;
  if (p.code === 'stocktake-closed') return notice('closed', undefined, true);
  if (p.code === 'idempotency-key-in-flight') return notice('inFlight');
  if (p.code === 'idempotency-key-reuse') return notice('keyReuse');
  if (p.errors.some((e) => e.code === 'not-expected')) return notice('notExpected');
  switch (p.status) {
    case 403:
      return notice('forbidden');
    case 404:
      return notice('notFound', undefined, true);
    case 409:
      return notice('conflict', p.detail ?? undefined);
    case 412:
      return notice('changed', undefined, true);
    case 422:
      return notice(
        'invalid',
        p.errors.map((e) => e.message).find(Boolean) ?? p.detail ?? undefined,
      );
    case 429:
      return notice('tooMany');
    default:
      return notice('generic', p.detail ?? undefined);
  }
}
