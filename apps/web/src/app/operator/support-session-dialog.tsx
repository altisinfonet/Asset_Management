'use client';

import { LifeBuoy } from 'lucide-react';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Badge } from '@/components/ui/badge';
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
import { toOperatorError } from '@/lib/operator/api';
import {
  openSupportView,
  operatorSupportApi,
  type OperatorSupportGrant,
} from '@/lib/operator/support';

/** The organisation a support session is started in: its id and name. */
export interface SupportTarget {
  id: string;
  name: string;
}

/**
 * The organisation row's support access (ED-82): "Support access granted until ... (read-only)" with
 * the Administrator's note and Start support session, or "No support access" (no way to look in).
 */
export function SupportGrantCell({
  organisation,
  grant,
  onStart,
}: {
  organisation: SupportTarget;
  grant: OperatorSupportGrant | undefined;
  onStart: (organisation: SupportTarget, grant: OperatorSupportGrant) => void;
}) {
  const { t, formatDateTime } = useI18n();
  if (!grant) return <span className="text-sm text-muted">{t('support.operator.noGrant')}</span>;
  return (
    <span className="flex flex-col items-start gap-1" data-testid="operator-support-grant">
      <Badge tone="warning" icon={LifeBuoy}>
        {t('support.operator.grantedUntil', {
          time: formatDateTime(grant.expires_at),
          level: t(`support.access.levelShort.${grant.level}`),
        })}
      </Badge>
      {grant.note ? (
        <span className="text-sm break-words text-muted">
          {t('support.operator.grantNote', { note: grant.note })}
        </span>
      ) : null}
      <Button
        size="sm"
        onClick={() => onStart(organisation, grant)}
        aria-label={t('support.operator.startNamed', { name: organisation.name })}
      >
        {t('support.operator.start')}
      </Button>
    </span>
  );
}

/**
 * Start support session (ED-82): a reason or ticket (required, the organisation sees it) and the
 * operator's authenticator code again. On success the API has set the support cookie, and the console
 * opens the organisation's app with a full page load: the app shows the support banner.
 */
export function SupportSessionDialog({
  target,
  onClose,
  onSessionEnded,
  onGrantGone,
}: {
  target: { organisation: SupportTarget; grant: OperatorSupportGrant } | null;
  onClose: () => void;
  /** A 401: the operator session ended (back to the sign-in). Returns whether it was one. */
  onSessionEnded: (error: UiError) => boolean;
  /** The grant was revoked or expired meanwhile: read the grants again. */
  onGrantGone: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ reason?: string; code?: string }>({});
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  // The last target keeps the wording while the dialog animates closed.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  const name = shown?.organisation.name ?? '';

  const close = () => {
    setReason('');
    setCode('');
    setErrors({});
    setError(null);
    setBusy(false);
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const text = reason.trim();
    const digits = code.replace(/\s+/g, '');
    const next: { reason?: string; code?: string } = {};
    if (!text) next.reason = t('support.operator.reasonRequired');
    if (!/^\d{6}$/.test(digits)) next.code = t('support.operator.codeInvalid');
    setErrors(next);
    setError(null);
    if (next.reason || next.code) return;
    setBusy(true);
    try {
      await operatorSupportApi.start(target.organisation.id, { code: digits, reason: text });
      openSupportView();
    } catch (err) {
      setBusy(false);
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.code === 'mfa-invalid-code') {
        setErrors({ code: t('support.operator.codeWrong') });
        setCode('');
      } else if (ui.code === 'support-access-not-granted') {
        setError({ ...ui, detail: t('support.operator.notGranted') });
        onGrantGone();
      } else {
        setError(ui);
      }
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('support.operator.dialogTitle', { name })}</DialogTitle>
            <DialogDescription>
              {shown
                ? t('support.operator.dialogDescription', {
                    name,
                    level: t(`support.banner.level.${shown.grant.level}`),
                    time: formatDateTime(shown.grant.expires_at),
                  })
                : null}
            </DialogDescription>
          </DialogHeader>
          <Field
            label={t('support.operator.reason')}
            hint={t('support.operator.reasonHint')}
            error={errors.reason}
            required
          >
            {(control) => (
              <Textarea
                name="reason"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                {...control}
              />
            )}
          </Field>
          <Field
            label={t('support.operator.code')}
            hint={t('support.operator.codeHint')}
            error={errors.code}
            required
          >
            {(control) => (
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={code}
                invalid={!!errors.code}
                onChange={(e) => setCode(e.target.value)}
                className="max-w-40 font-tag"
                {...control}
              />
            )}
          </Field>
          <FormError
            message={error ? (error.detail ?? uiErrorText(t, error)) : null}
            requestId={error?.requestId}
          />
          <DialogFooter>
            <Button type="button" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={busy}>
              <LifeBuoy aria-hidden className="size-4" />
              {t('support.operator.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
