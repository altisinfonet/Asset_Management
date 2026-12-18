'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AccessDenied } from '@/components/auth/access-denied';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { toUiError, type UiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { sessionDeviceLabel } from '@/lib/auth/session-label';
import { useAuth } from '@/lib/auth/auth-context';
import type { ReauthRequest, SessionInfo } from '@/lib/auth/types';
import { routes } from '@/lib/routes';
import { FederatedSection } from './federated-section';
import { NewRecoveryCodesDialog } from './new-recovery-codes-dialog';
import { ReauthDialog } from './reauth-dialog';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; sessions: SessionInfo[] }
  | { kind: 'error'; error: UiError };

type OpenDialog = 'off' | 'codes' | 'others' | null;

/**
 * Account security (the time zone and the language are on Account > Preferences since 0.8.1): whether two-step verification is on, with "Turn off" and "New recovery codes"
 * (each re-authenticates with the password or an authenticator code) or "Set up" when it is off,
 * and the list of signed-in devices with a revoke button each (M1-WEB-03). Revoked sessions fail on
 * their next request (M1-AUTH-03). The current device is signed out with "Sign out", not revoked here.
 * "Sign out all other devices" ends every other session at once (`DELETE /v1/auth/sessions`, ASVS 3.3.3,
 * AT-031), after a confirmation that says how many devices it ends.
 *
 * `GET /v1/auth/me` says whether the organisation enforces MFA for this user (`mfa_policy.required`,
 * M2-AUTH-01): then "Turn off" is disabled up front with the explanation. The API's
 * `403 mfa-required-by-policy` stays as a fallback (a policy that changed since
 * the page loaded); once seen, the button is disabled for the rest of the visit.
 */
export function SecurityScreen() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const auth = useAuth();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [revoking, setRevoking] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [policyLocked, setPolicyLocked] = useState(false);
  const [justTurnedOff, setJustTurnedOff] = useState(false);
  const router = useRouter();

  // 0.8.1: the time zone and the language moved to Account > Preferences; an old link to their section follows them
  useEffect(() => {
    const hash = window.location.hash;
    if (hash === '#account-time-zone' || hash === '#account-language') {
      router.replace(`${routes.preferences}${hash}`);
    }
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .listSessions(controller.signal)
      .then((sessions) => setLoad({ kind: 'ready', sessions }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoad({ kind: 'error', error: toUiError(err) });
      });
    return () => controller.abort();
  }, []);

  const revoke = useCallback(
    async (session: SessionInfo) => {
      setRevoking(session.id);
      try {
        await authApi.revokeSession(session.id);
        setLoad((current) =>
          current.kind === 'ready'
            ? { kind: 'ready', sessions: current.sessions.filter((s) => s.id !== session.id) }
            : current,
        );
        toast({ variant: 'success', title: t('security.revoked') });
      } catch (err) {
        const ui = toUiError(err);
        toast({ variant: 'danger', title: t(ui.messageKey), requestId: ui.requestId });
      } finally {
        setRevoking(null);
      }
    },
    [t, toast],
  );

  const revokeOthers = async () => {
    await authApi.revokeOtherSessions();
    setLoad((current) =>
      current.kind === 'ready'
        ? { kind: 'ready', sessions: current.sessions.filter((s) => s.current) }
        : current,
    );
    toast({ variant: 'success', title: t('security.revokedOthers') });
  };
  const otherCount = load.kind === 'ready' ? load.sessions.filter((s) => !s.current).length : 0;

  const mfaEnabled = auth.me?.user.mfa_enabled === true;
  const policyRequired = auth.me?.mfa_policy.required === true;
  const turnOffLocked = policyLocked || policyRequired;

  const turnOff = async (reauth: ReauthRequest) => {
    await authApi.disableMfa(reauth);
    // The API signed out every OTHER device and kept this one; re-read the principal for the status.
    await auth.refresh();
    // ... so the device list shrinks too (best effort: the list is only informational).
    void authApi
      .listSessions()
      .then((sessions) => setLoad({ kind: 'ready', sessions }))
      .catch(() => undefined);
    setJustTurnedOff(true);
    setDialog(null);
    toast({ variant: 'success', title: t('security.mfaOffDone') });
  };

  const regenerate = async (reauth: ReauthRequest) => {
    const result = await authApi.regenerateRecoveryCodes(reauth);
    setDialog(null);
    setNewCodes(result.recovery_codes);
  };

  return (
    <>
      <PageTitle title={t('security.title')} />
      <PageHeader title={t('security.title')} description={t('security.description')} />

      <div className="flex max-w-3xl flex-col gap-6">
        <section
          aria-labelledby="security-mfa"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="security-mfa" className="flex items-center gap-2 text-lg font-semibold">
                {t('security.mfaHeading')}
                <Badge tone={mfaEnabled ? 'success' : 'neutral'}>
                  {mfaEnabled ? t('security.mfaOn') : t('security.mfaOff')}
                </Badge>
              </h2>
              <p className="mt-1 text-base text-muted">
                {mfaEnabled ? t('security.mfaOnDescription') : t('security.mfaOffDescription')}
              </p>
            </div>
            {mfaEnabled ? (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setDialog('codes')}>{t('security.mfaNewCodes')}</Button>
                <Button
                  className="text-danger-text"
                  disabled={turnOffLocked}
                  aria-describedby={turnOffLocked ? 'security-mfa-policy' : undefined}
                  onClick={() => setDialog('off')}
                >
                  {t('security.mfaTurnOff')}
                </Button>
              </div>
            ) : (
              <Button asChild variant="primary">
                <Link href={routes.mfaEnrol(routes.security)}>
                  {justTurnedOff ? t('security.setUpAgain') : t('security.setUp')}
                </Link>
              </Button>
            )}
          </div>
          {mfaEnabled && turnOffLocked ? (
            <p id="security-mfa-policy" className="mt-3 text-sm text-muted">
              {t('security.mfaPolicyLocked')}
            </p>
          ) : null}
        </section>

        <section
          aria-labelledby="security-sessions"
          aria-busy={load.kind === 'loading'}
          className="rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="security-sessions" className="text-lg font-semibold">
                {t('security.sessionsHeading')}
              </h2>
              <p className="mt-1 mb-3 text-base text-muted">{t('security.sessionsDescription')}</p>
            </div>
            {otherCount > 0 ? (
              <Button className="text-danger-text" onClick={() => setDialog('others')}>
                {t('security.revokeOthers')}
              </Button>
            ) : null}
          </div>

          {load.kind === 'loading' ? (
            <div role="status" className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <span className="sr-only">{t('security.loading')}</span>
            </div>
          ) : null}

          {load.kind === 'error' && load.error.kind === 'forbidden' ? (
            <AccessDenied requestId={load.error.requestId} />
          ) : null}
          {load.kind === 'error' && load.error.kind !== 'forbidden' ? (
            <Banner tone="danger" title={t('security.loadFailed')}>
              {t(load.error.messageKey)}
            </Banner>
          ) : null}

          {load.kind === 'ready' ? (
            <div className="relative overflow-x-auto">
              <table className="w-full text-start text-base">
                <caption className="sr-only">{t('security.sessionsLabel')}</caption>
                <thead>
                  <tr className="border-b border-border text-sm text-muted">
                    <th scope="col" className="py-2 pe-4 font-medium">
                      {t('security.device')}
                    </th>
                    <th scope="col" className="py-2 pe-4 font-medium">
                      {t('security.ip')}
                    </th>
                    <th scope="col" className="py-2 pe-4 font-medium">
                      {t('security.lastActive')}
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">{t('common.moreActions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {load.sessions.map((session) => (
                    <tr key={session.id} className="border-b border-border last:border-b-0">
                      <th scope="row" className="py-2 pe-4 font-normal">
                        <span className="me-2" data-testid="session-device">
                          {sessionDeviceLabel(session, t, '')}
                        </span>
                        {session.current ? (
                          <Badge tone="primary">{t('security.current')}</Badge>
                        ) : null}
                      </th>
                      <td className="py-2 pe-4 font-tag text-sm">{session.ip}</td>
                      <td className="py-2 pe-4 whitespace-nowrap">
                        {formatDateTime(session.last_seen_at)}
                      </td>
                      <td className="py-2 text-end">
                        {session.current ? null : (
                          <Button
                            size="sm"
                            loading={revoking === session.id}
                            aria-label={t('security.revokeLabel', {
                              device: sessionDeviceLabel(session, t, session.ip ?? ''),
                            })}
                            onClick={() => void revoke(session)}
                          >
                            {t('security.revoke')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        {/* ED-98: Google and Microsoft accounts that sign in to this account (only when the Cloud offers them) */}
        <FederatedSection />

        {/* M6-MOBL-02 (ED-80): Delete my account (App Store 5.1.1(v), Google Play, DPDP Act) */}
        <section
          aria-labelledby="security-delete"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="security-delete" className="text-lg font-semibold">
                {t('accountDeletion.sectionHeading')}
              </h2>
              <p className="mt-1 text-base text-muted">{t('accountDeletion.sectionDescription')}</p>
            </div>
            <Button asChild className="text-danger-text">
              <Link href={routes.deleteAccount}>{t('accountDeletion.sectionAction')}</Link>
            </Button>
          </div>
        </section>
      </div>

      <ReauthDialog
        open={dialog === 'off'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('security.offTitle')}
        description={t('security.offDescription')}
        details={
          <ul className="list-disc ps-5 text-base text-muted">
            <li>{t('security.offImpactCodes')}</li>
            <li>{t('security.offImpactDevices')}</li>
          </ul>
        }
        confirmLabel={t('security.offConfirm')}
        confirmVariant="danger"
        onSubmit={turnOff}
        onPolicyBlocked={() => setPolicyLocked(true)}
        policyTitle={t('security.mfaPolicyTitle')}
        policyBody={t('security.mfaPolicyBody')}
      />
      <ReauthDialog
        open={dialog === 'codes'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('security.newCodesTitle')}
        description={t('security.newCodesDescription')}
        confirmLabel={t('security.newCodesConfirm')}
        onSubmit={regenerate}
        policyTitle={t('security.mfaPolicyTitle')}
        policyBody={t('security.mfaPolicyBody')}
      />
      <ConfirmDialog
        open={dialog === 'others'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('security.revokeOthersTitle')}
        description={t('security.revokeOthersDescription')}
        confirmLabel={t('security.revokeOthersConfirm')}
        destructive
        onConfirm={revokeOthers}
      >
        <p className="text-base text-muted">
          {t('security.revokeOthersImpact', { count: otherCount })}
        </p>
      </ConfirmDialog>
      <NewRecoveryCodesDialog codes={newCodes} onClose={() => setNewCodes(null)} />
    </>
  );
}
