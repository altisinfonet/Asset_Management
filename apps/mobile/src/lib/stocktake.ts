import { ApiError, type components } from '@assettracker/api-client';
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
  return `${counts.found} of ${counts.expected} found`;
}

/** What the place or filter of a stocktake is ("Library and below", "Chromebooks", "Laptops in Gym"). */
export function scopeLine(s: Stocktake): string {
  const parts: string[] = [];
  if (s.saved_view_name) parts.push(`Filter: ${s.saved_view_name}`);
  else if (s.saved_view_id) parts.push('A saved filter');
  if (s.category_name) parts.push(s.category_name);
  if (s.location_name)
    parts.push(s.include_sublocations ? `${s.location_name} and below` : s.location_name);
  return parts.join(' · ');
}

/** The list row's right-hand side: "62%" while open, "Done" or "Cancelled" after. */
export function statusLabel(s: Stocktake): string {
  if (s.status === 'completed') return 'Done';
  if (s.status === 'cancelled') return 'Cancelled';
  return `${s.progress_percent}%`;
}

/** The name of a scanned item: its tag, else the code as scanned. */
export function itemLabel(item: Pick<StocktakeItem, 'asset_tag' | 'code'>): string {
  return item.asset_tag ?? item.code ?? 'Unknown code';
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
  if (result.outcome === 'found') return result.duplicate ? 'Already counted' : 'Found';
  if (result.outcome === 'unexpected') return 'Unexpected';
  return 'Unknown';
}

/** The sentence said with a scan's answer (announced to screen readers). */
export function scanText(result: ScanResult): string {
  const label = itemLabel(result.item);
  switch (result.outcome) {
    case 'found':
      return result.duplicate
        ? `${label} was already counted. Nothing changed.`
        : `${label} found.`;
    case 'unexpected': {
      const where = result.item.expected_location_name;
      if (result.duplicate) return `${label} was already recorded as unexpected.`;
      if (result.item.unexpected_reason === 'checked_out') return checkedOutQuestion(result.item);
      if (result.item.unexpected_reason === 'in_place') return unexpectedQuestion(result.item);
      return where
        ? `${label} is not expected here: it is registered in ${where}.`
        : `${label} is not expected here: it has no registered place.`;
    }
    default:
      return result.duplicate
        ? `${label} was already recorded as unknown.`
        : `${label}: no asset you can see has this label. Recorded as unknown.`;
  }
}

/** Who holds a checked-out asset, in words ("Julie Dahl"; "someone" when the name is not known). */
export function holderOf(item: Pick<StocktakeItem, 'checked_out'>): string {
  const c = item.checked_out;
  if (c?.holder_name) return c.holder_name;
  if (c?.holder_type === 'location') return 'another place';
  if (c?.holder_type === 'asset') return 'another asset';
  return 'someone';
}

/** "MOB00019 is checked out to Julie Dahl, but it was found here." */
export function checkedOutQuestion(item: StocktakeItem): string {
  return `${itemLabel(item)} is checked out to ${holderOf(item)}, but it was found here.`;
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
      ? `${label} is registered in ${item.expected_location_name}, inside this place.`
      : `${label} is registered inside this place.`;
  }
  return item.expected_location_name
    ? `${label} is registered in ${item.expected_location_name}.`
    : `${label} has no registered place.`;
}

/** The Last: line's words after a checked-out asset ("checked out to Julie Dahl, found here"). */
export function lastDetail(result: Pick<ScanResult, 'outcome' | 'item'>): string | null {
  if (result.outcome !== 'unexpected' || result.item.unexpected_reason !== 'checked_out')
    return null;
  return `checked out to ${holderOf(result.item)}, found here`;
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
    return { enabled: false, reason: 'Your role cannot check assets in.' };
  }
  if (!s.location_id) {
    return { enabled: false, reason: 'This stocktake has no place to check it in at.' };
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
  const parts = [`${applied} ${applied === 1 ? 'change' : 'changes'} applied`];
  parts.push(`${ignored} left as ${ignored === 1 ? 'it was' : 'they were'}`);
  if (failed > 0) parts.push(`${failed} could not be applied`);
  return `Stocktake completed: ${parts.join(', ')}.`;
}

/** The words of a stocktake request the server refused (or that got no answer). */
export function explainStocktakeFailure(err: unknown): {
  title: string;
  body: string;
  conflict?: boolean;
} {
  if (err instanceof NetworkError) return OFFLINE_TEXT;
  if (!(err instanceof ApiError)) return { title: 'Something went wrong', body: 'Try again.' };
  const p = problemOf(err)!;
  if (p.code === 'stocktake-closed') {
    return {
      title: 'Stocktake closed',
      body: 'This stocktake was completed or cancelled; nothing more can be counted in it.',
      conflict: true,
    };
  }
  if (p.code === 'idempotency-key-in-flight') {
    return {
      title: 'Still being processed',
      body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
    };
  }
  if (p.code === 'idempotency-key-reuse') {
    return {
      title: 'Could not send',
      body: 'This request was changed after it was first sent. Do it again.',
    };
  }
  if (p.errors.some((e) => e.code === 'not-expected')) {
    return {
      title: 'Not expected here',
      body: 'Only the assets this stocktake expects can be marked Found or Missing.',
    };
  }
  switch (p.status) {
    case 403:
      return {
        title: 'Not allowed',
        body: 'Your role cannot do this. Marking assets lost or moving them needs a role that can change assets; checking them in needs a role that can check assets in.',
      };
    case 404:
      return {
        title: 'Not found',
        body: 'This stocktake does not exist, or it is outside your locations.',
        conflict: true,
      };
    case 409:
      return { title: 'Not possible now', body: p.detail ?? 'The stocktake changed meanwhile.' };
    case 412:
      return {
        title: 'Changed meanwhile',
        body: 'Someone changed this stocktake. It has been reloaded; check it and try again.',
        conflict: true,
      };
    case 422:
      return {
        title: 'Check the stocktake',
        body:
          p.errors.map((e) => e.message).find(Boolean) ??
          p.detail ??
          'The server could not accept this.',
      };
    case 429:
      return {
        title: 'Too many unknown codes',
        body: 'Wait a minute before scanning more codes that match no asset.',
      };
    default:
      return { title: 'Something went wrong', body: p.detail ?? 'Try again.' };
  }
}
