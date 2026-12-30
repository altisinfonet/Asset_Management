'use client';

import { useRef, useState } from 'react';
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
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { operatorApi, toOperatorError, type OperatorOrganisation } from '@/lib/operator/api';

/** What the dialog does: cancel, undo the cancellation, put on legal hold, lift the hold. */
export type LifecycleMode = 'cancel' | 'undo' | 'hold' | 'release';

/** The server's default window (`ORGANISATION_CANCEL_RETENTION_DAYS`), shown as the hint. */
const DEFAULT_RETENTION_DAYS = 30;

const COPY = {
  cancel: {
    title: 'operator.organisations.lifecycle.cancelTitle',
    description: 'operator.organisations.lifecycle.cancelDescription',
    confirm: 'operator.organisations.lifecycle.cancelConfirm',
  },
  undo: {
    title: 'operator.organisations.lifecycle.undoTitle',
    description: 'operator.organisations.lifecycle.undoDescription',
    confirm: 'operator.organisations.lifecycle.undoConfirm',
  },
  hold: {
    title: 'operator.organisations.lifecycle.holdTitle',
    description: 'operator.organisations.lifecycle.holdDescription',
    confirm: 'operator.organisations.lifecycle.holdConfirm',
  },
  release: {
    title: 'operator.organisations.lifecycle.releaseTitle',
    description: 'operator.organisations.lifecycle.releaseDescription',
    confirm: 'operator.organisations.lifecycle.releaseConfirm',
  },
} as const;

/**
 * M6-TOPS-02 (ED-94): "Cancel organisation...", "Undo cancel...", "Legal hold..." and "Lift legal
 * hold..." of the operator console. A reason is required to cancel and to put on hold (it goes to
 * the operator audit log); cancelling also takes the days until the deletion (30 to 365, empty:
 * the server default).
 */
export function LifecycleDialog({
  target,
  onClose,
  onChanged,
  onSessionEnded,
}: {
  target: { organisation: OperatorOrganisation; mode: LifecycleMode } | null;
  onClose: () => void;
  onChanged: (org: OperatorOrganisation, mode: LifecycleMode) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  const [errors, setErrors] = useState<{ reason?: string; days?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const daysRef = useRef<HTMLInputElement>(null);
  // The last target keeps the title and wording while the dialog animates closed.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  const mode = shown?.mode ?? 'cancel';
  const name = shown?.organisation.name ?? '';
  const reasonRequired = mode === 'cancel' || mode === 'hold';

  const close = () => {
    setReason('');
    setDays('');
    setErrors({});
    setError(null);
    setBusy(false);
    onClose();
  };

  const confirm = async () => {
    if (!target) return;
    const text = reason.trim();
    const found: { reason?: string; days?: string } = {};
    if (reasonRequired && !text)
      found.reason = t('operator.organisations.lifecycle.reasonRequired');
    let retention: number | undefined;
    if (mode === 'cancel' && days.trim()) {
      retention = Number(days.trim());
      if (!Number.isInteger(retention) || retention < 30 || retention > 365) {
        found.days = t('operator.organisations.lifecycle.retentionDaysInvalid');
      }
    }
    setErrors(found);
    if (found.reason) reasonRef.current?.focus();
    else if (found.days) daysRef.current?.focus();
    if (found.reason || found.days) return;
    setBusy(true);
    setError(null);
    try {
      const id = target.organisation.id;
      const updated =
        mode === 'cancel'
          ? await operatorApi.cancel(id, text, retention)
          : mode === 'undo'
            ? await operatorApi.undoCancel(id, text || undefined)
            : await operatorApi.legalHold(id, mode === 'hold', text || undefined);
      setReason('');
      setDays('');
      setBusy(false);
      onChanged(updated, mode);
    } catch (err) {
      setBusy(false);
      const ui = toOperatorError(err);
      if (!onSessionEnded(ui)) setError(ui);
    }
  };

  const copy = COPY[mode];
  const danger = mode === 'cancel';
  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(copy.title, { name })}</DialogTitle>
          <DialogDescription>{t(copy.description)}</DialogDescription>
        </DialogHeader>
        <Field
          label={t('operator.organisations.confirm.reason')}
          hint={t('operator.organisations.confirm.reasonHint')}
          required={reasonRequired}
          error={errors.reason}
        >
          {(control) => (
            <Textarea
              ref={reasonRef}
              name="reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              {...control}
            />
          )}
        </Field>
        {mode === 'cancel' ? (
          <Field
            label={t('operator.organisations.lifecycle.retentionDays')}
            hint={t('operator.organisations.lifecycle.retentionDaysHint', {
              days: DEFAULT_RETENTION_DAYS,
            })}
            error={errors.days}
          >
            {(control) => (
              <Input
                ref={daysRef}
                name="retention_days"
                inputMode="numeric"
                autoComplete="off"
                className="w-28"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                {...control}
              />
            )}
          </Field>
        ) : null}
        <FormError message={error ? uiErrorText(t, error) : null} requestId={error?.requestId} />
        <DialogFooter>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            onClick={() => void confirm()}
          >
            {t(copy.confirm)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
