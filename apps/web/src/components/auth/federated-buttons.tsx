'use client';

import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import {
  federatedApi,
  type FederatedProvider,
  type FederatedProviderId,
  goToProvider,
  rememberFlow,
  useFederatedProviders,
} from '@/lib/auth/federated';
import { isStatus } from '@/lib/auth/messages';

/** The provider's mark (their brand guidelines ask for it on the button). Decorative: the text names the provider. */
export function ProviderMark({ provider }: { provider: FederatedProviderId }) {
  if (provider === 'google') {
    return (
      <svg aria-hidden viewBox="0 0 48 48" className="size-5 shrink-0">
        <path
          fill="#FFC107"
          d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
        />
        <path
          fill="#FF3D00"
          d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
        />
        <path
          fill="#4CAF50"
          d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
        />
        <path
          fill="#1976D2"
          d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
        />
      </svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 21 21" className="size-5 shrink-0">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

/**
 * "Sign in with Google" / "Sign in with Microsoft" below the password form (ED-98), and the same buttons as "Sign up
 * with ..." on the sign-up page. Only the providers the Cloud has switched on are shown (none: nothing at all, not even
 * the "or" line). A click asks the API for the provider's address (the API sets its sealed flow cookie) and sends the
 * whole page there; the provider sends the person back to `/auth/callback/<provider>/`.
 */
export function FederatedButtons({
  intent,
  next,
  providers: given,
}: {
  intent: 'sign_in' | 'sign_up';
  /** Where to go after signing in (already checked by `safeNext`). */
  next?: string;
  /** For tests and stories; otherwise read from the API. */
  providers?: FederatedProvider[];
}) {
  const t = useT();
  const loaded = useFederatedProviders();
  const providers = given ?? loaded;
  const [busy, setBusy] = useState<FederatedProviderId | null>(null);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  if (providers.length === 0) return null;

  const go = async (provider: FederatedProviderId) => {
    setBusy(provider);
    setError(null);
    try {
      const url = await federatedApi.start(provider, intent);
      rememberFlow({ provider, intent, ...(next ? { next } : {}) });
      goToProvider(url);
      // the page is leaving: the button stays busy
    } catch (err) {
      const ui = toUiError(err);
      setError(
        isStatus(err, 429)
          ? { message: t('federated.errors.tooMany') }
          : { message: t(ui.messageKey), requestId: ui.requestId },
      );
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-sm text-muted" role="presentation">
        <span className="h-px flex-1 bg-border" />
        <span>{t('federated.or')}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      {providers.map((provider) => (
        <Button
          key={provider.id}
          type="button"
          loading={busy === provider.id}
          disabled={busy !== null && busy !== provider.id}
          onClick={() => void go(provider.id)}
        >
          {busy === provider.id ? null : <ProviderMark provider={provider.id} />}
          {intent === 'sign_up'
            ? t('federated.signUpWith', { provider: provider.name })
            : t('federated.signInWith', { provider: provider.name })}
        </Button>
      ))}
      <FormError message={error?.message} requestId={error?.requestId} />
    </div>
  );
}
