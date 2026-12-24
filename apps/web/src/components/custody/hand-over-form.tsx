'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { receiptView, type ReceiptOnTheSpotRequest } from '@/lib/custody/receipt';
import { receiptApi, receiptKeys } from '@/lib/custody/receipt-api';
import { uiErrorText } from '@/lib/error-text';
import { assetsApi } from '@/lib/registry/api';
import { routes } from '@/lib/routes';

const MAX_WORDS = 500;

const CLOSED = {
  confirmed: 'custody.handOver.confirmed',
  sorted: 'custody.handOver.sorted',
  ended: 'custody.handOver.ended',
} as const;

/**
 * The screen turned towards the receiver (V1.1-6): the asset, "I received it" with their typed name,
 * or "This isn't right". The answer is recorded with the signed-in staff account.
 */
export function HandOverForm({ assignmentId }: { assignmentId: string }) {
  const { t } = useI18n();
  const { me, can } = useAuth();
  const client = useQueryClient();
  const detail = useQuery({
    queryKey: receiptKeys.detail(assignmentId),
    queryFn: () => receiptApi.detail(assignmentId),
    retry: false,
  });
  const assetId = detail.data?.asset_id;
  // whether the hand-over still is the asset's current one (an ended one stays readable)
  const asset = useQuery({
    // its own key: this copy has no expansions, which the asset page (`['asset', id]`) needs
    queryKey: ['asset', assetId, 'hand-over'],
    queryFn: () => assetsApi.get(assetId!),
    enabled: !!assetId,
    retry: false,
  });
  const [received, setReceived] = useState(false);
  const [name, setName] = useState('');
  const [reporting, setReporting] = useState(false);
  const [words, setWords] = useState('');
  const [errors, setErrors] = useState<{ name?: string; words?: string }>({});
  const [failure, setFailure] = useState<UiError | null>(null);
  const [sending, setSending] = useState<ReceiptOnTheSpotRequest['answer'] | null>(null);
  const [done, setDone] = useState(false);
  const keeper = useRef(createKeyKeeper());

  const back = (
    <div>
      <Button asChild>
        {assetId ? (
          <Link href={routes.assetView(assetId)}>{t('custody.handOver.back')}</Link>
        ) : (
          <Link href={routes.assets}>{t('custody.handOver.backToAssets')}</Link>
        )}
      </Button>
    </div>
  );

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <h1 className="text-3xl font-semibold text-text">{t('custody.handOver.thankYou')}</h1>
        <p className="text-md text-muted">{t('custody.handOver.thankYouText')}</p>
        {back}
      </div>
    );
  }
  if (detail.isPending || (assetId && asset.isPending)) {
    return <Skeleton className="h-64 w-full" />;
  }

  const data = detail.data;
  const view = data ? receiptView(data) : undefined;
  const ended = !!asset.data && asset.data.value.current_assignment?.assignment_id !== assignmentId;
  const closed =
    view === 'confirmed' || view === 'sorted' ? view : ended ? ('ended' as const) : null;
  if (!data || closed) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold text-text">{t('custody.handOver.title')}</h1>
        <Banner tone="info">
          {closed ? t(CLOSED[closed]) : uiErrorText(t, getApi().toUiError(detail.error))}
        </Banner>
        {back}
      </div>
    );
  }

  const staff = me?.user.display_name ?? '';
  const giver = data.checked_out_by?.name ?? staff;
  const tag = data.asset.asset_tag;

  const send = async (answer: ReceiptOnTheSpotRequest['answer']) => {
    const typed = name.trim();
    const comment = words.trim();
    const next: typeof errors = {};
    if (!typed) next.name = t('form.required');
    if (answer === 'not_right' && comment.length > MAX_WORDS) {
      next.words = t('form.tooLong', { max: MAX_WORDS });
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const body: ReceiptOnTheSpotRequest = {
      answer,
      typed_name: typed,
      device: 'web',
      ...(answer === 'not_right' && comment ? { comment } : {}),
    };
    setSending(answer);
    setFailure(null);
    try {
      await receiptApi.confirmHere(assignmentId, body, {
        idempotencyKey: keeper.current.keyFor(body),
      });
      setDone(true);
      await Promise.all(
        [receiptKeys.all[0], 'asset', 'assets', 'asset-history'].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (err) {
      const ui = getApi().toUiError(err);
      if (ui.kind !== 'network' && ui.kind !== 'server') keeper.current.renew();
      setFailure(ui);
      // answered or ended meanwhile: show that
      await Promise.all([detail.refetch(), asset.refetch()]);
    } finally {
      setSending(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (received) void send('confirmed');
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold text-text">
        {t('custody.handOver.giving', { staff: giver, tag })}
      </h1>
      <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4">
        <span className="font-tag text-xl font-medium">{tag}</span>
        {data.asset.name ? <span className="text-md">{data.asset.name}</span> : null}
        {data.asset.model_name && data.asset.model_name !== data.asset.name ? (
          <span className="text-base text-muted">{data.asset.model_name}</span>
        ) : null}
      </div>
      {failure ? (
        <FormError message={uiErrorText(t, failure)} requestId={failure.requestId} />
      ) : null}
      {can('asset:checkout') ? null : (
        <Banner tone="warning">{t('custody.handOver.notAllowed')}</Banner>
      )}
      <Checkbox
        label={t('custody.handOver.received', { tag })}
        labelClassName="text-md"
        checked={received}
        onCheckedChange={(v) => setReceived(v === true)}
      />
      <Field label={t('custody.handOver.yourName')} required error={errors.name}>
        {(control) => (
          <Input
            {...control}
            invalid={!!errors.name}
            maxLength={200}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Button
        type="submit"
        variant="primary"
        loading={sending === 'confirmed'}
        disabled={!received || !can('asset:checkout')}
      >
        {t('custody.handOver.confirm')}
      </Button>
      {reporting ? (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <Field
            label={t('custody.handOver.whatsWrong')}
            error={errors.words}
            hint={t('custody.handOver.counter', { used: words.length, max: MAX_WORDS })}
          >
            {(control) => (
              <Textarea
                {...control}
                invalid={!!errors.words}
                value={words}
                onChange={(event) => setWords(event.target.value)}
              />
            )}
          </Field>
          <div>
            <Button
              loading={sending === 'not_right'}
              disabled={!can('asset:checkout')}
              onClick={() => void send('not_right')}
            >
              {t('custody.handOver.send')}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="link" size="sm" onClick={() => setReporting(true)}>
            {t('custody.handOver.notRight')}
          </Button>
        </div>
      )}
      <p className="text-sm text-muted">{t('custody.handOver.recordedWith', { staff })}</p>
    </form>
  );
}
