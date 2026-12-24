'use client';

import { DirectionProvider } from '@radix-ui/react-direction';
import { languageDirection } from '@assettracker/schemas';
import { ApiError } from '@axemtra/api-client';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { DocumentLanguage, I18nProvider, useI18n, type TranslationKey } from '@/i18n';
import { toUiError, type UiError } from '@/lib/api';
import {
  receiptLinkApi,
  type ReceiptLink,
  type ReceiptLinkAnswerBody,
} from '@/lib/custody/receipt-link-api';
import { uiErrorText } from '@/lib/error-text';

const MAX_WORDS = 500;

const CLOSED = {
  expired: 'receiptLink.expired',
  used: 'receiptLink.used',
  ended: 'receiptLink.ended',
  answered: 'receiptLink.answered',
} as const satisfies Record<string, TranslationKey>;

type Answer = ReceiptLinkAnswerBody['answer'];

/** What became of the link; `open` still takes an answer. */
type State =
  | { kind: 'loading' }
  | { kind: 'open' }
  | { kind: 'done'; answer: Answer }
  | { kind: 'closed'; reason: keyof typeof CLOSED; ask: string }
  | { kind: 'invalid' }
  | { kind: 'failed'; error: UiError };

/** The states that end the page; null for a failure that may pass (network, server, too many tries). */
function finalState(err: unknown): State | null {
  if (!(err instanceof ApiError)) return null;
  // 400: too short or too long to be a token
  if (err.status === 404 || err.status === 400) return { kind: 'invalid' };
  if (err.status !== 410) return null;
  const { reason, ask } = (err.body ?? {}) as { reason?: string; ask?: string };
  return reason && reason in CLOSED
    ? { kind: 'closed', reason: reason as keyof typeof CLOSED, ask: ask ?? '' }
    : { kind: 'invalid' };
}

/**
 * The receiver's page of an e-mailed link (`/confirm-receipt?token=`, V1.1-6): no login and no
 * navigation. Opening it answers nothing (mail scanners open links); only the buttons do. It speaks
 * the organisation's language once the link is read.
 */
export function ConfirmReceiptScreen() {
  const token = useSearchParams().get('token');
  const [link, setLink] = useState<ReceiptLink | null>(null);
  const [state, setState] = useState<State>(token ? { kind: 'loading' } : { kind: 'invalid' });

  useEffect(() => {
    if (!token) return;
    let live = true;
    receiptLinkApi.show(token).then(
      (found) => {
        if (!live) return;
        setLink(found);
        setState({ kind: 'open' });
      },
      (err: unknown) => {
        if (live) setState(finalState(err) ?? { kind: 'failed', error: toUiError(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [token]);

  const page = (
    // the organisation's language is fixed: no switcher once it is known
    <AuthLayout languageSwitcher={!link}>
      <Card token={token ?? ''} link={link} state={state} onState={setState} />
    </AuthLayout>
  );
  if (!link) return page;
  return (
    <I18nProvider locale={link.locale} language={link.language} timeZone={link.time_zone}>
      {/* pinned: the visitor's own language, which the app sets too, may arrive later */}
      <DocumentLanguage language={link.language} pinned />
      <DirectionProvider dir={languageDirection(link.language)}>{page}</DirectionProvider>
    </I18nProvider>
  );
}

function Card({
  token,
  link,
  state,
  onState,
}: {
  token: string;
  link: ReceiptLink | null;
  state: State;
  onState: (state: State) => void;
}) {
  const { t } = useI18n();

  if (state.kind === 'loading') {
    return (
      <AuthCard title={t('receiptLink.title')}>
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <span className="sr-only">{t('receiptLink.loading')}</span>
        </div>
      </AuthCard>
    );
  }
  if (state.kind === 'invalid') {
    return <Notice title={t('receiptLink.invalidTitle')}>{t('receiptLink.invalid')}</Notice>;
  }
  if (state.kind === 'closed') {
    return (
      <Notice title={t('receiptLink.closedTitle')}>
        {t(CLOSED[state.reason], { name: state.ask })}
      </Notice>
    );
  }
  if (state.kind === 'failed') {
    return (
      <AuthCard title={t('receiptLink.title')} focusHeading>
        <FormError message={failureText(t, state.error)} requestId={state.error.requestId} />
      </AuthCard>
    );
  }
  if (state.kind === 'done') {
    return (
      <Notice title={link?.organisation_name ?? t('receiptLink.title')}>
        {t(
          state.answer === 'confirmed'
            ? 'receiptLink.thanksConfirmed'
            : 'receiptLink.thanksReported',
        )}
      </Notice>
    );
  }
  return link ? <HandOver token={token} link={link} onState={onState} /> : null;
}

/** A card with one sentence and nothing to press. */
function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <AuthCard title={title} description={children} focusHeading />;
}

function failureText(t: ReturnType<typeof useI18n>['t'], error: UiError): string {
  return error.kind === 'rate_limited' ? t('receiptLink.tooMany') : uiErrorText(t, error);
}

/** The hand-over and its two answers. */
function HandOver({
  token,
  link,
  onState,
}: {
  token: string;
  link: ReceiptLink;
  onState: (state: State) => void;
}) {
  const { t, formatDate } = useI18n();
  const [reporting, setReporting] = useState(false);
  const [words, setWords] = useState('');
  const [sending, setSending] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<UiError | null>(null);
  // set at once, before the buttons are drawn busy: a double click sends one answer
  const busy = useRef(false);

  const send = async (answer: Answer) => {
    if (busy.current) return;
    busy.current = true;
    setSending(answer);
    setFailure(null);
    const comment = words.trim();
    try {
      await receiptLinkApi.answer({
        token,
        answer,
        ...(answer === 'not_right' && comment ? { comment } : {}),
      });
      onState({ kind: 'done', answer });
    } catch (err) {
      const final = finalState(err);
      if (final) return onState(final);
      setFailure(toUiError(err));
      setSending(null);
      busy.current = false;
    }
  };

  const day = formatDate(link.handed_over_at, { dateStyle: 'long' });
  const { asset_tag: tag, name, model_name: model } = link.asset;

  return (
    <AuthCard title={link.organisation_name}>
      <p data-testid="handed-over" className="text-md">
        {link.handed_over_by
          ? t('receiptLink.handedBy', { name: link.handed_over_by, day })
          : t('receiptLink.handed', { day })}
      </p>
      <div className="flex flex-col gap-1 rounded-lg border border-border p-4 break-words">
        <span className="font-tag text-xl font-medium">{tag}</span>
        {name ? <span className="text-md">{name}</span> : null}
        {model && model !== name ? <span className="text-base text-muted">{model}</span> : null}
      </div>
      {failure ? (
        <FormError message={failureText(t, failure)} requestId={failure.requestId} />
      ) : null}
      <Button
        variant="primary"
        loading={sending === 'confirmed'}
        disabled={sending !== null}
        onClick={() => void send('confirmed')}
      >
        {t('receiptLink.received')}
      </Button>
      {reporting ? (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <Field label={t('receiptLink.whatsWrong')}>
            {(control) => (
              <Textarea
                {...control}
                autoFocus
                maxLength={MAX_WORDS}
                value={words}
                onChange={(event) => setWords(event.target.value)}
              />
            )}
          </Field>
          <Button
            loading={sending === 'not_right'}
            disabled={sending !== null}
            onClick={() => void send('not_right')}
          >
            {t('receiptLink.send')}
          </Button>
        </div>
      ) : (
        <Button disabled={sending !== null} onClick={() => setReporting(true)}>
          {t('receiptLink.notRight')}
        </Button>
      )}
    </AuthCard>
  );
}
