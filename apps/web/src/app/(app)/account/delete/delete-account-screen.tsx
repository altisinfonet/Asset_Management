'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { toUiError, type UiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { errorCode, isStatus, tooManyAttemptsMessage } from '@/lib/auth/messages';
import type { AccountDeletionPreview } from '@/lib/auth/types';
import { routes } from '@/lib/routes';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: AccountDeletionPreview }
  | { kind: 'error'; error: UiError };

/** Where the browser goes after the deletion: a public page (the session is gone). */
export function deletedUrl(eraseAfter: string, others: number): string {
  const params = new URLSearchParams({ erase: eraseAfter.slice(0, 10) });
  if (others > 0) params.set('others', String(others));
  return `${routes.accountDeleted}?${params.toString()}`;
}

/**
 * Account > Delete account (M6-MOBL-02, ED-80; App Store 5.1.1(v), Google Play, the DPDP Act's right to erasure).
 * Explains what is deleted, what is kept and when; refuses up front for the organisation's only Administrator
 * (`last_administrator` of `GET /v1/auth/me/deletion`, and the API's `409 last-administrator` as a fallback); asks
 * for the password, the authenticator code when the login has one, the optional "all my logins" and the email typed
 * as the final confirmation. After `POST /v1/auth/me/deletion` the session is gone (the API cleared the cookie):
 * the whole page is left for the public "Your account is being deleted" page, which drops every in-memory state.
 */
export function DeleteAccountScreen() {
  const { t } = useI18n();
  const auth = useAuth();
  const email = auth.me?.user.email ?? '';
  const organisation = auth.me?.tenant.name ?? '';
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [all, setAll] = useState(false);
  const [typed, setTyped] = useState('');
  const [errors, setErrors] = useState<{ password?: string; totp?: string; typed?: string }>({});
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [lastAdmin, setLastAdmin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const totpRef = useRef<HTMLInputElement>(null);
  const typedRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .getAccountDeletion(controller.signal)
      .then((preview) => setLoad({ kind: 'ready', preview }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoad({ kind: 'error', error: toUiError(err) });
      });
    return () => controller.abort();
  }, []);

  const preview = load.kind === 'ready' ? load.preview : null;
  const days = preview?.grace_days ?? 7;
  const refused = lastAdmin || preview?.last_administrator === true;
  const reachable = preview?.other_organisations.filter((o) => !o.last_administrator) ?? [];
  const blocked = preview?.other_organisations.filter((o) => o.last_administrator) ?? [];

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!preview) return;
    const found: typeof errors = {};
    if (!password) found.password = t('accountDeletion.passwordRequired');
    if (preview.mfa_required && !/^\d{6}$/.test(totp.replace(/\s+/g, '')))
      found.totp = t('accountDeletion.totpRequired');
    if (typed.trim().toLowerCase() !== email.toLowerCase())
      found.typed = t('accountDeletion.typeEmailMismatch');
    setErrors(found);
    if (found.password) return passwordRef.current?.focus();
    if (found.totp) return totpRef.current?.focus();
    if (found.typed) return typedRef.current?.focus();
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await authApi.deleteMyAccount({
        password,
        ...(preview.mfa_required ? { totp_code: totp.replace(/\s+/g, '') } : {}),
        all_organisations: all,
      });
      const sent = result.other_organisations.filter(
        (o) => o.outcome === 'confirmation_sent',
      ).length;
      // A full page load: every query, cache and context of the signed-in app goes with it.
      window.location.replace(deletedUrl(result.erase_after, sent));
    } catch (err) {
      setSubmitting(false);
      const code = errorCode(err);
      if (code === 'last-administrator') {
        setLastAdmin(true);
      } else if (code === 'reauth-failed') {
        setErrors({ password: t('accountDeletion.reauthFailed') });
        passwordRef.current?.focus();
      } else if (isStatus(err, 422)) {
        setErrors({ totp: t('accountDeletion.totpRequired') });
        totpRef.current?.focus();
      } else if (isStatus(err, 429)) {
        setFormError({ message: tooManyAttemptsMessage(err, t) });
      } else {
        const ui = toUiError(err);
        setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
      }
    }
  };

  return (
    <>
      <PageTitle title={t('accountDeletion.title')} />
      <PageHeader
        title={t('accountDeletion.title')}
        description={t('accountDeletion.description', { organisation, days })}
      />

      <div className="flex max-w-3xl flex-col gap-6">
        {load.kind === 'loading' ? (
          <div role="status" className="flex flex-col gap-2">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
            <span className="sr-only">{t('accountDeletion.loading')}</span>
          </div>
        ) : null}
        {load.kind === 'error' ? (
          <Banner tone="danger" title={t('accountDeletion.loadFailed')}>
            {t(load.error.messageKey)}
          </Banner>
        ) : null}

        {preview ? (
          <section
            aria-labelledby="delete-what"
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
          >
            <div>
              <h2 id="delete-what" className="text-lg font-semibold">
                {t('accountDeletion.deletedHeading')}
              </h2>
              <ul className="mt-2 list-disc pl-5 text-base text-muted">
                <li>{t('accountDeletion.deleted.signIn')}</li>
                <li>{t('accountDeletion.deleted.personal', { days })}</li>
              </ul>
            </div>
            <div>
              <h2 className="text-lg font-semibold">{t('accountDeletion.keptHeading')}</h2>
              <ul className="mt-2 list-disc pl-5 text-base text-muted">
                <li>{t('accountDeletion.kept.records')}</li>
                <li>{t('accountDeletion.kept.audit')}</li>
              </ul>
            </div>
            <div>
              <h2 className="text-lg font-semibold">{t('accountDeletion.whenHeading')}</h2>
              <p className="mt-2 text-base text-muted">{t('accountDeletion.when', { days })}</p>
            </div>
            {preview.items_checked_out > 0 ? (
              <Banner tone="warning">
                {t('accountDeletion.itemsOut', { count: preview.items_checked_out })}
              </Banner>
            ) : null}
            <p className="text-sm text-muted">
              <Link
                href={routes.deleteAccountInfo}
                className="text-primary-text underline underline-offset-2"
              >
                {t('accountDeletion.done.info')}
              </Link>
            </p>
          </section>
        ) : null}

        {preview && refused ? (
          <Banner tone="danger" title={t('accountDeletion.lastAdminTitle', { organisation })}>
            <p>{t('accountDeletion.lastAdminBody')}</p>
            <p className="mt-2 flex flex-wrap gap-3">
              <Link
                href={routes.settings('users')}
                className="font-medium underline underline-offset-2"
              >
                {t('accountDeletion.lastAdminUsers')}
              </Link>
              <Link
                href={routes.settings('data-export')}
                className="font-medium underline underline-offset-2"
              >
                {t('accountDeletion.lastAdminExport')}
              </Link>
            </p>
          </Banner>
        ) : null}

        {preview && !refused ? (
          <section
            aria-labelledby="delete-confirm"
            className="rounded-lg border border-danger bg-surface p-4"
          >
            <h2 id="delete-confirm" className="mb-3 text-lg font-semibold">
              {t('accountDeletion.confirmHeading')}
            </h2>
            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
              <PasswordField
                label={t('accountDeletion.password')}
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={setPassword}
                error={errors.password}
                inputRef={passwordRef}
              />
              {preview.mfa_required ? (
                <Field
                  label={t('accountDeletion.totp')}
                  hint={t('accountDeletion.totpHint')}
                  error={errors.totp}
                  required
                >
                  {(control) => (
                    <Input
                      ref={totpRef}
                      name="totp_code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={totp}
                      onChange={(e) => setTotp(e.target.value)}
                      className="max-w-40 font-tag"
                      {...control}
                    />
                  )}
                </Field>
              ) : null}
              {preview.other_organisations.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <Checkbox
                    checked={all}
                    onCheckedChange={(v) => setAll(v === true)}
                    disabled={reachable.length === 0}
                    label={t('accountDeletion.allOrganisations')}
                  />
                  {reachable.length > 0 ? (
                    <p className="pl-6 text-sm text-muted">
                      {t('accountDeletion.allOrganisationsHint', {
                        names: reachable.map((o) => o.name).join(', '),
                      })}
                    </p>
                  ) : null}
                  {blocked.map((o) => (
                    <p key={o.slug} className="pl-6 text-sm text-muted">
                      {t('accountDeletion.otherLastAdmin', { name: o.name })}
                    </p>
                  ))}
                </div>
              ) : null}
              <Field
                label={t('accountDeletion.typeEmail')}
                hint={t('accountDeletion.typeEmailHint', { email })}
                error={errors.typed}
                required
              >
                {(control) => (
                  <Input
                    ref={typedRef}
                    name="confirm_email"
                    type="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    {...control}
                  />
                )}
              </Field>
              <FormError message={formError?.message} requestId={formError?.requestId} />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="danger" loading={submitting}>
                  {t('accountDeletion.submit')}
                </Button>
                <Button asChild>
                  <Link href={routes.security}>{t('accountDeletion.cancel')}</Link>
                </Button>
              </div>
            </form>
          </section>
        ) : null}
      </div>
    </>
  );
}
