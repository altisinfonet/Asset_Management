'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  operatorApi,
  toOperatorError,
  type OperatorDemoReset,
  type OperatorOrganisation,
} from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';

const POLL_MS = 2000;
/** After this many failed status reads in a row the dialog stops asking. */
const MAX_READ_FAILURES = 5;

/**
 * ED-110: Reset demo data of the sales demo organisation. The API only queues the reset (the scheduler runs it), so
 * the dialog reads the newest reset when it opens and then every 2 seconds while one is running, also one started
 * somewhere else. `onDone` is called once when a reset the dialog followed has succeeded.
 */
export function DemoResetDialog({
  organisation,
  open,
  onOpenChange,
  onDone,
}: {
  organisation: OperatorOrganisation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DemoReset
          key={organisation.id}
          organisation={organisation}
          onClose={() => onOpenChange(false)}
          onDone={onDone}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The dialog's content: mounted while it is open, so every opening starts afresh. */
function DemoReset({
  organisation,
  onClose,
  onDone,
}: {
  organisation: OperatorOrganisation;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useI18n();
  const { ended } = useOperatorSession();
  const { id, name } = organisation;
  const [reset, setReset] = useState<OperatorDemoReset | null>(null);
  const [loading, setLoading] = useState(true);
  /** A reset ran while the dialog was open: its end is this dialog's result, not the "last reset". */
  const [watched, setWatched] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [polls, setPolls] = useState(0);
  /** The status could not be read several times in a row: no more polling. */
  const [unreadable, setUnreadable] = useState(false);
  const running = reset?.state === 'running';
  const readFailures = useRef(0);
  /** Set at once on the first press: `posting` is only seen after the next render. */
  const inFlight = useRef(false);
  /** A reset is being followed and `onDone` not yet called for it. */
  const following = useRef(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const closeButton = useRef<HTMLButtonElement>(null);

  const show = useCallback((next: OperatorDemoReset) => {
    setReset(next);
    if (next.state === 'running') {
      following.current = true;
      setWatched(true);
    } else if (next.state === 'succeeded' && following.current) {
      following.current = false;
      onDoneRef.current?.();
    }
  }, []);
  const fail = useCallback(
    (err: unknown) => {
      const ui = toOperatorError(err);
      if (ui.status === 401) ended();
      else setError(ui);
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .demoResetStatus(id, controller.signal)
      .then(show)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) fail(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, show, fail]);

  // One read at a time: the next one is planned when this one has answered (or failed).
  useEffect(() => {
    if (!running || unreadable) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      operatorApi
        .demoResetStatus(id, controller.signal)
        .then((next) => {
          readFailures.current = 0;
          setError(null);
          show(next);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          fail(err);
          if (toOperatorError(err).status === 401) return;
          readFailures.current += 1;
          if (readFailures.current >= MAX_READ_FAILURES) setUnreadable(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setPolls((n) => n + 1);
        });
    }, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [running, unreadable, polls, id, show, fail]);

  /**
   * The POST answered 409. A reset that is running (started in another tab), or that has just ended, is followed as if
   * this dialog had started it; any other refusal (a job still waiting for the scheduler) is shown.
   */
  const followRunning = async (refusal: unknown) => {
    try {
      const current = await operatorApi.demoResetStatus(id);
      if (current.state === 'running' || current.state === 'succeeded') {
        following.current = true;
        setWatched(true);
        show(current);
      } else {
        show(current);
        fail(refusal);
      }
    } catch (err) {
      fail(toOperatorError(err).status === 401 ? err : refusal);
    }
  };

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPosting(true);
    setError(null);
    try {
      show(await operatorApi.requestDemoReset(id));
    } catch (err) {
      if (toOperatorError(err).status === 409) await followRunning(err);
      else fail(err);
    } finally {
      inFlight.current = false;
      setPosting(false);
    }
  };

  const finished = reset?.state === 'succeeded' || reset?.state === 'failed';
  const done = watched && reset?.state === 'succeeded';
  /** Nothing more happens here: Close is what is left to do, and gets the focus. */
  const over = (watched && finished) || unreadable;
  useEffect(() => {
    if (over) closeButton.current?.focus();
  }, [over]);
  const errorText = error
    ? unreadable
      ? t('operator.organisations.demo.statusUnreadable')
      : uiErrorText(t, error)
    : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('operator.organisations.demo.title')}</DialogTitle>
        <DialogDescription>{t('operator.organisations.demo.confirm', { name })}</DialogDescription>
      </DialogHeader>
      {!watched && finished ? (
        <div className="flex flex-col gap-1 text-sm" data-testid="demo-last-reset">
          <p className="font-medium">{t('operator.organisations.demo.lastResult')}</p>
          <Outcome reset={reset} />
        </div>
      ) : null}
      <div role="status" className="flex flex-col gap-1">
        {running && !unreadable ? <p>{t('operator.organisations.demo.running')}</p> : null}
        {watched && finished ? <Outcome reset={reset} /> : null}
      </div>
      <FormError message={errorText} requestId={error?.requestId} />
      <DialogFooter>
        <Button ref={closeButton} onClick={onClose}>
          {over ? t('common.close') : t('common.cancel')}
        </Button>
        {done || unreadable ? null : (
          <Button
            variant="danger"
            loading={posting}
            disabled={loading || posting || running}
            onClick={() => void confirm()}
          >
            {t('operator.organisations.demo.confirmButton')}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** How a finished reset ended: when and how much was written, or the API's reason. */
function Outcome({ reset }: { reset: OperatorDemoReset }) {
  const { t, formatDateTime, formatNumber } = useI18n();
  if (reset.state === 'failed') {
    return (
      <>
        <p className="font-medium text-danger-text">{t('operator.organisations.demo.failed')}</p>
        {reset.reason ? <p>{reset.reason}</p> : null}
      </>
    );
  }
  return (
    <>
      <p className="font-medium">{t('operator.organisations.demo.done')}</p>
      {reset.finished_at ? (
        <p>
          {t('operator.organisations.demo.doneAt', { time: formatDateTime(reset.finished_at) })}
        </p>
      ) : null}
      {reset.written ? (
        <p>
          {t('operator.organisations.demo.records', {
            records: formatNumber(reset.written.records),
          })}
        </p>
      ) : null}
    </>
  );
}
