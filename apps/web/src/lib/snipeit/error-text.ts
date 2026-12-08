import type { Translator } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { importProblemOf } from '@/lib/imports/api';
import type { SnipeItRunState } from './api';

export interface SnipeErrorText {
  /** The sentence to show. */
  message: string;
  requestId?: string;
  /** The problem code (`import-wrong-state`, `integration-connection-missing` ...). */
  code?: string;
  /** What exactly was refused, one line each (the problem's field errors). */
  details: string[];
}

const RUN_STATES: readonly SnipeItRunState[] = [
  'fetching',
  'fetched',
  'dry_running',
  'dry_run_done',
  'committing',
  'completed',
  'failed',
  'cancelled',
];

/**
 * The sentence for a failed call of a Snipe-IT run: the run problems get their own wording (the state
 * the run is in, "run the dry run again", the connection is gone, another run is busy); everything else
 * is the `fallback` followed by the problem's own message.
 */
export function snipeErrorText(t: Translator['t'], err: unknown, fallback: string): SnipeErrorText {
  const ui = getApi().toUiError(err);
  const problem = importProblemOf(err);
  const base = { requestId: ui.requestId, code: ui.code, details: [] as string[] };
  switch (problem?.code) {
    case 'import-wrong-state': {
      const state = problem.state as string | undefined;
      return {
        ...base,
        message: t('snipeit.problems.wrongState', {
          state:
            state && (RUN_STATES as readonly string[]).includes(state)
              ? t(`snipeit.states.${state as SnipeItRunState}`)
              : '?',
        }),
      };
    }
    case 'import-stale-dry-run':
      return { ...base, message: t('snipeit.problems.stale') };
    case 'integration-connection-missing':
      return { ...base, message: t('snipeit.problems.connectionMissing') };
    case 'import-quota-exceeded':
      return { ...base, message: t('snipeit.problems.busy') };
    default:
      return {
        ...base,
        message: `${fallback} ${uiErrorText(t, ui)}`,
        details: ui.fieldErrors.map((e) => e.message),
      };
  }
}
