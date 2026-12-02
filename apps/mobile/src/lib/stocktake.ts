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
 * **Ignore** it (it stays registered where it is), or **Flag** it (no decision on the phone: left for
 * review on the web; the completion does not move it).
 */
export type Decision = 'move' | 'ignore' | 'flag';

export interface Decided {
  action: Decision;
  /** For the finish summary and the list ("AT-00911: move"). */
  tag: string | null;
}

export const EMPTY_COUNTS: StocktakeCounts = {
  expected: 0,
  found: 0,
  missing: 0,
  pending: 0,
  unexpected: 0,
  unknown: 0,
  misplaced: 0,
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

/** The unexpected sheet's question: "AT-00911 is registered in Gym." */
export function unexpectedQuestion(item: StocktakeItem): string {
  const label = itemLabel(item);
  return item.expected_location_name
    ? `${label} is registered in ${item.expected_location_name}.`
    : `${label} has no registered place.`;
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
 * person may change assets), else `ignore`. The unexpected ones: `ignore` by default; each **Move**
 * and **Ignore** of the sheet is sent as that item's resolution (Move only when allowed); a **Flag**
 * sends nothing for the item (the default, ignore, applies: it stays where it is registered, and the
 * stocktake's unexpected list shows it on the web).
 */
export function completeBody(
  choices: FinishChoices,
  permissions: readonly string[],
  s: Pick<Stocktake, 'location_id'>,
): CompleteBody {
  const moving = canMove(permissions, s);
  const resolutions: NonNullable<CompleteBody['resolutions']> = [];
  for (const [itemId, d] of Object.entries(choices.decisions)) {
    if (d.action === 'move' && moving) resolutions.push({ item_id: itemId, action: 'move' });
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
  const out: Record<Decision, number> = { move: 0, ignore: 0, flag: 0 };
  for (const d of Object.values(decisions)) out[d.action] += 1;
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
        body: 'Your role cannot do this. Marking assets lost or moving them needs a role that can change assets.',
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
