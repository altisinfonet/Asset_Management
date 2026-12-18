'use client';

import { useEffect, useState } from 'react';
import { ProviderMark } from '@/components/auth/federated-buttons';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import {
  FEDERATED_PROVIDERS,
  federatedApi,
  type FederatedIdentity,
  type FederatedProviderId,
  goToProvider,
  isFederatedProviderId,
  PROVIDER_NAMES,
  rememberFlow,
  useFederatedProviders,
} from '@/lib/auth/federated';
import type { ReauthRequest } from '@/lib/auth/types';
import { ReauthDialog } from './reauth-dialog';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; identities: FederatedIdentity[] }
  | { kind: 'error'; message: string };

/**
 * Account > Security, "Google and Microsoft" (ED-98): which provider accounts sign in to this account, Link (the
 * password or an authenticator code first, then the provider's own sign-in in this browser) and Unlink (the password
 * always stays, so the account can still sign in). Shown only when the Cloud offers a provider or one is still linked.
 * Coming back from the provider, the callback page opens this page with `?linked=<provider>`.
 */
export function FederatedSection() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const offered = useFederatedProviders();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [linking, setLinking] = useState<FederatedProviderId | null>(null);
  const [unlinking, setUnlinking] = useState<FederatedProviderId | null>(null);
  const [justLinked, setJustLinked] = useState<FederatedProviderId | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const linked = url.searchParams.get('linked');
    if (linked && isFederatedProviderId(linked)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address, then removed from it
      setJustLinked(linked);
      url.searchParams.delete('linked');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const controller = new AbortController();
    federatedApi
      .list(controller.signal)
      .then((identities) => setLoad({ kind: 'ready', identities }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setLoad({ kind: 'error', message: t(toUiError(err).messageKey) });
      });
    return () => controller.abort();
  }, [t]);

  const identities = load.kind === 'ready' ? load.identities : [];
  const shown = FEDERATED_PROVIDERS.filter(
    (p) => offered.some((o) => o.id === p) || identities.some((i) => i.provider === p),
  );
  if (shown.length === 0 && load.kind !== 'error') return null;

  const startLink = async (reauth: ReauthRequest) => {
    if (!linking) return;
    const url = await federatedApi.startLink(linking, reauth);
    rememberFlow({ provider: linking, intent: 'link' });
    goToProvider(url);
  };

  const unlink = async () => {
    if (!unlinking) return;
    const provider = unlinking;
    try {
      await federatedApi.unlink(provider);
      setLoad((current) =>
        current.kind === 'ready'
          ? { kind: 'ready', identities: current.identities.filter((i) => i.provider !== provider) }
          : current,
      );
      toast({
        variant: 'success',
        title: t('federated.security.unlinked', { provider: PROVIDER_NAMES[provider] }),
      });
    } catch (err) {
      const ui = toUiError(err);
      toast({ variant: 'danger', title: t(ui.messageKey), requestId: ui.requestId });
    }
  };

  return (
    <section
      aria-labelledby="security-federated"
      aria-busy={load.kind === 'loading'}
      className="rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="security-federated" className="text-lg font-semibold">
        {t('federated.security.heading')}
      </h2>
      <p className="mt-1 mb-3 text-base text-muted">{t('federated.security.description')}</p>
      {justLinked ? (
        <Banner tone="success">
          {t('federated.security.linkedNow', { provider: PROVIDER_NAMES[justLinked] })}
        </Banner>
      ) : null}
      {load.kind === 'loading' ? (
        <div role="status" className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <span className="sr-only">{t('security.loading')}</span>
        </div>
      ) : null}
      {load.kind === 'error' ? (
        <Banner tone="danger" title={t('federated.security.loadFailed')}>
          {load.message}
        </Banner>
      ) : null}
      {load.kind === 'ready' ? (
        <ul className="flex flex-col divide-y divide-border">
          {shown.map((provider) => {
            const identity = identities.find((i) => i.provider === provider);
            const name = PROVIDER_NAMES[provider];
            const canLink = offered.some((o) => o.id === provider);
            return (
              <li
                key={provider}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
                data-testid={`federated-${provider}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <ProviderMark provider={provider} />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-base font-medium">
                      {name}
                      <Badge tone={identity ? 'success' : 'neutral'}>
                        {identity
                          ? t('federated.security.linked')
                          : t('federated.security.notLinked')}
                      </Badge>
                    </p>
                    {identity ? (
                      <p className="truncate text-sm text-muted">
                        {identity.email
                          ? t('federated.security.linkedAs', {
                              email: identity.email,
                              date: formatDateTime(identity.linked_at),
                            })
                          : t('federated.security.linkedOn', {
                              date: formatDateTime(identity.linked_at),
                            })}
                      </p>
                    ) : null}
                  </div>
                </div>
                {identity ? (
                  <Button
                    className="text-danger-text"
                    aria-label={t('federated.security.unlinkLabel', { provider: name })}
                    onClick={() => setUnlinking(provider)}
                  >
                    {t('federated.security.unlink')}
                  </Button>
                ) : canLink ? (
                  <Button
                    aria-label={t('federated.security.linkLabel', { provider: name })}
                    onClick={() => setLinking(provider)}
                  >
                    {t('federated.security.link')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <ReauthDialog
        open={linking !== null}
        onOpenChange={(open) => !open && setLinking(null)}
        title={t('federated.security.linkTitle', {
          provider: linking ? PROVIDER_NAMES[linking] : '',
        })}
        description={t('federated.security.linkDescription', {
          provider: linking ? PROVIDER_NAMES[linking] : '',
        })}
        confirmLabel={t('federated.security.linkConfirm', {
          provider: linking ? PROVIDER_NAMES[linking] : '',
        })}
        onSubmit={startLink}
        policyTitle={t('security.mfaPolicyTitle')}
        policyBody={t('security.mfaPolicyBody')}
      />
      <ConfirmDialog
        open={unlinking !== null}
        onOpenChange={(open) => !open && setUnlinking(null)}
        title={t('federated.security.unlinkTitle', {
          provider: unlinking ? PROVIDER_NAMES[unlinking] : '',
        })}
        description={t('federated.security.unlinkDescription', {
          provider: unlinking ? PROVIDER_NAMES[unlinking] : '',
        })}
        confirmLabel={t('federated.security.unlinkConfirm')}
        destructive
        onConfirm={unlink}
      />
    </section>
  );
}
