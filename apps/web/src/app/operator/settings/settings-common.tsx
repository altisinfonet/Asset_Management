'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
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
import { Input } from '@/components/ui/input';
import { useI18n, type Translator } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import type { StoredSecret, Tab } from '@/lib/operator/settings';

export const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const CODE = /^\d{6}$/;

export type FieldErrors = Partial<Record<string, string>>;

/** What the server refused, by field (`/google/client_id` is `google.client_id`). */
export const fieldErrorsOf = (ui: UiError): FieldErrors =>
  Object.fromEntries(
    ui.fieldErrors.map((e) => [e.pointer.replace(/^\//, '').replace(/\//g, '.'), e.message]),
  );

/** The hint of a secret's field: that one is stored, and which. */
export function secretHint(t: Translator['t'], secret: StoredSecret | undefined) {
  if (!secret?.set) return undefined;
  return secret.last4
    ? t('operatorSettings.secretStored', { last4: secret.last4 })
    : t('operatorSettings.secretStoredShort');
}

export type SessionEnded = (ui: UiError) => boolean;

/** One tab's settings: read once, replaced by the answer of every change. */
export function useSettingsTab<T>(read: (signal?: AbortSignal) => Promise<Tab<T>>) {
  const { ended } = useOperatorSession();
  const [tab, setTab] = useState<Tab<T> | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  /** True when the operator's session ended: the shell goes to the sign-in. */
  const sessionEnded = useCallback(
    (ui: UiError) => {
      if (ui.status !== 401) return false;
      ended();
      return true;
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal)
      .then((next) => {
        setTab(next);
        setFailed(false);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !sessionEnded(toOperatorError(err))) setFailed(true);
      });
    return () => controller.abort();
  }, [read, sessionEnded, round]);

  const reload = useCallback(() => {
    setTab(null);
    setRound((r) => r + 1);
  }, []);
  return { tab, setTab, failed, reload, sessionEnded };
}

/** While a tab loads, or why it did not. */
export function TabPlaceholder({ failed, reload }: { failed: boolean; reload: () => void }) {
  const { t } = useI18n();
  return failed ? (
    <Banner tone="danger" action={<Button onClick={reload}>{t('common.retry')}</Button>}>
      {t('operatorSettings.loadFailed')}
    </Banner>
  ) : (
    <p role="status" aria-busy="true" className="text-base text-muted">
      {t('common.loading')}
    </p>
  );
}

export function SettingsCard({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold text-text">
          {title}
        </h2>
        {description ? <p className="max-w-prose text-base text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function LastChange({ at, by }: { at: string | null; by: string | null }) {
  const { t, formatDateTime } = useI18n();
  if (!at) return null;
  return (
    <p className="text-sm text-muted">
      {t('operatorSettings.lastChange', { when: formatDateTime(at), who: by ?? '' })}
    </p>
  );
}

export interface CodeAction {
  title: string;
  text: string;
  /** The button that makes the change. */
  label: string;
  run: (code: string) => Promise<void>;
}

/**
 * Every change of the settings asks for the operator's authenticator code again. A wrong code stays in the dialog; a
 * refusal of the values themselves closes it, so the marked fields can be corrected (`onRefused`).
 */
export function CodeDialog({
  action,
  onClose,
  onRefused,
  onReload,
  sessionEnded,
}: {
  action: CodeAction | null;
  onClose: () => void;
  onRefused?: (errors: FieldErrors) => void;
  onReload: () => void;
  sessionEnded: SessionEnded;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(action);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (action && action !== shown) {
    setShown(action);
    setCode('');
    setCodeError(undefined);
    setError(null);
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!shown || busy) return;
    if (!CODE.test(code)) {
      setCodeError(t('operatorPayments.code.invalid'));
      return;
    }
    setBusy(true);
    setCodeError(undefined);
    setError(null);
    try {
      await shown.run(code);
      onClose();
    } catch (err) {
      const ui = toOperatorError(err);
      if (sessionEnded(ui)) return;
      setCode('');
      if (ui.code === 'mfa-invalid-code') {
        setCodeError(t('operatorPayments.code.wrong'));
        return;
      }
      if (ui.fieldErrors.length > 0 && onRefused) {
        onRefused(fieldErrorsOf(ui));
        onClose();
        return;
      }
      setError(ui);
    } finally {
      setBusy(false);
    }
  };
  const stale = error?.status === 412;

  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{shown?.title}</DialogTitle>
          <DialogDescription>{shown?.text}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void submit(e)}>
          <Field
            label={t('operatorPayments.code.label')}
            hint={t('operatorSettings.codeHint')}
            required
            error={codeError}
          >
            {(control) => (
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="w-40 font-tag tracking-widest"
                autoFocus
                value={code}
                // a pasted "123 456" keeps only its digits
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                {...control}
              />
            )}
          </Field>
          <FormError
            message={
              error
                ? stale
                  ? t('operatorSettings.stale')
                  : `${t('operatorSettings.saveFailed')} ${uiErrorText(t, error)}`
                : null
            }
            requestId={stale ? undefined : error?.requestId}
          />
          <DialogFooter>
            <Button onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            {stale ? (
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  onReload();
                }}
              >
                {t('operatorSettings.reload')}
              </Button>
            ) : (
              <Button type="submit" variant="primary" loading={busy}>
                {shown?.label}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
