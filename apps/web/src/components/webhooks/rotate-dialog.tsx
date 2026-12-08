'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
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
import { getApi, type UiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import {
  DEFAULT_OVERLAP_HOURS,
  webhookKeys,
  webhooksApi,
  type WebhookEndpoint,
  type WebhookEndpointWithSecret,
} from '@/lib/webhooks/api';
import { SecretOnce } from './webhook-parts';

const OPTION =
  'flex cursor-pointer items-start gap-3 rounded-lg border border-border-strong bg-surface p-3 hover:bg-sunken has-[:checked]:border-primary has-[:checked]:bg-primary-subtle has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus';

/**
 * Rotate the signing secret (M5-HOOK-03): first the choice of what happens to the old secret (keep it
 * for 24 hours, the default, or stop it now), then the new secret shown once, with until when both
 * signatures are sent.
 */
export function RotateSecretDialog({
  open,
  onOpenChange,
  endpoint,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: WebhookEndpoint;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [overlap, setOverlap] = useState(DEFAULT_OVERLAP_HOURS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [rotated, setRotated] = useState<WebhookEndpointWithSecret | null>(null);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset when (re)opened */
    setOverlap(DEFAULT_OVERLAP_HOURS);
    setBusy(false);
    setError(null);
    setRotated(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open]);

  const rotate = async () => {
    setBusy(true);
    setError(null);
    try {
      // the answer holds the new secret: kept in this dialog's state only
      setRotated(await webhooksApi.rotateSecret(endpoint.id, overlap));
      void client.invalidateQueries({ queryKey: webhookKeys.one(endpoint.id) });
      void client.invalidateQueries({ queryKey: webhookKeys.list() });
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="webhook-rotate-dialog">
        {rotated ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('webhooks.secret.rotatedTitle')}</DialogTitle>
              <DialogDescription className="wrap-anywhere">{rotated.url}</DialogDescription>
            </DialogHeader>
            <SecretOnce endpoint={rotated} rotated />
            <DialogFooter>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                {t('webhooks.secret.done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('webhooks.rotate.title')}</DialogTitle>
              <DialogDescription>{t('webhooks.rotate.body')}</DialogDescription>
            </DialogHeader>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-base font-medium text-text">
                {t('webhooks.rotate.legend')}
              </legend>
              {[
                {
                  hours: DEFAULT_OVERLAP_HOURS,
                  label: t('webhooks.rotate.keep'),
                  hint: t('webhooks.rotate.keepHint'),
                },
                { hours: 0, label: t('webhooks.rotate.stop'), hint: t('webhooks.rotate.stopHint') },
              ].map((option) => (
                <label key={option.hours} className={cn(OPTION)}>
                  <input
                    type="radio"
                    name="webhook-overlap"
                    value={option.hours}
                    checked={overlap === option.hours}
                    onChange={() => setOverlap(option.hours)}
                    className="mt-1 size-4 shrink-0 accent-primary"
                  />
                  <span className="flex flex-col">
                    <span className="text-base font-medium text-text">{option.label}</span>
                    <span className="text-sm text-muted">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {error ? (
              <FormError
                message={`${t('webhooks.rotate.failed')} ${uiErrorText(t, error)}`}
                requestId={error.requestId}
              />
            ) : null}
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
              <Button variant="primary" loading={busy} onClick={() => void rotate()}>
                {t('webhooks.rotate.confirm')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
