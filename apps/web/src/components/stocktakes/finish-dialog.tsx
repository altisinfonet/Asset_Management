'use client';

import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { uiErrorText } from '@/lib/error-text';
import {
  stocktakesApi,
  type Resolution,
  type Stocktake,
  type StocktakeCompleteResult,
} from '@/lib/stocktakes/api';
import {
  allowedActions,
  finishBody,
  permissionNote,
  planSummary,
  safeDefaults,
  type AssetPerms,
  type FinishDefaults,
  type ResolutionPlan,
} from '@/lib/stocktakes/helpers';

/**
 * "Finish stocktake..." (WEB-18): the variance, what to do by default with the missing assets and
 * with the ones found here that belong elsewhere, the choices made per item (each can be changed or
 * dropped here), what that will do in numbers, then `complete` with one `Idempotency-Key` per body
 * (a resend after a lost answer is not applied twice). The answer (applied / failed / ignored, and
 * why each failure failed) stays on screen until the dialog is closed.
 */
export function FinishDialog({
  open,
  onOpenChange,
  stocktake,
  plan,
  onPlanChange,
  perms,
  onCompleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stocktake: Stocktake;
  plan: ResolutionPlan;
  onPlanChange: (plan: Map<string, Resolution>) => void;
  /** May mark lost and move (`asset:update`), may check in (`asset:checkin`). */
  perms: AssetPerms;
  onCompleted: (result: StocktakeCompleteResult) => void;
}) {
  const { t } = useI18n();
  const [defaults, setDefaults] = useState<FinishDefaults>({
    missing: 'ignore',
    unexpected: 'ignore',
  });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [result, setResult] = useState<StocktakeCompleteResult | null>(null);
  const keys = useRef(createKeyKeeper());

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a new finish starts clean
      setError(null);
      setResult(null);
      setNote('');
      keys.current.renew();
    }
  }, [open]);

  const variance = useQuery({
    queryKey: ['stocktakes', 'finish-variance', stocktake.id],
    queryFn: () => stocktakesApi.allItems(stocktake.id, { variance: true }),
    enabled: open && !result,
    staleTime: 0,
  });
  const items = useMemo(() => variance.data ?? [], [variance.data]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const canUpdateAssets = perms.update;
  const effective = safeDefaults(defaults, perms);
  const summary = planSummary(items, plan, effective, perms);
  const permissionText = permissionNote(perms);
  const overrides = [...plan].filter(([id]) => byId.has(id));
  const counts = stocktake.counts;
  const actionLabel = (action: Resolution) => t(`stocktakes.resolution.${action}`);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const body = finishBody(items, plan, effective, perms, note);
    try {
      const done = await stocktakesApi.complete(stocktake.id, body, keys.current.keyFor(body));
      setResult(done);
      onCompleted(done);
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
    }
  };

  const errorText = (ui: UiError) =>
    ui.code === 'stocktake-closed'
      ? t('stocktakes.finish.closed')
      : ui.kind === 'forbidden'
        ? t('stocktakes.finish.forbidden')
        : uiErrorText(t, ui);
  const tagOf = (itemId: string) => {
    const item = byId.get(itemId);
    return item?.asset_tag ?? item?.code ?? itemId.slice(-6);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('stocktakes.finish.title', { name: stocktake.name })}</DialogTitle>
          <DialogDescription>{t('stocktakes.finish.description')}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="flex flex-col gap-3" data-testid="finish-result">
            <Banner
              tone={result.summary.failed > 0 ? 'warning' : 'success'}
              title={t('stocktakes.finish.done')}
            >
              {t('stocktakes.finish.result', result.summary)}
            </Banner>
            {result.failures.length > 0 ? (
              <section aria-label={t('stocktakes.finish.failures')}>
                <h3 className="text-sm font-semibold">{t('stocktakes.finish.failures')}</h3>
                <ul className="mt-1 list-disc pl-5 text-base">
                  {result.failures.map((f) => (
                    <li key={f.item_id}>
                      {t('stocktakes.finish.failure', { tag: tagOf(f.item_id), detail: f.detail })}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <section aria-label={t('stocktakes.finish.summary')}>
              <h3 className="text-sm font-semibold">{t('stocktakes.finish.summary')}</h3>
              <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-base sm:grid-cols-3">
                {(
                  [
                    'expected',
                    'found',
                    'missing',
                    'pending',
                    'unexpected',
                    'checked_out',
                    'unknown',
                    'misplaced',
                    'flagged',
                  ] as const
                ).map((key) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt className="text-muted">{t(`stocktakes.counts.${key}`)}</dt>
                    <dd className="tabular-nums">{counts[key]}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {permissionText ? <Banner tone="info">{t(permissionText)}</Banner> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('stocktakes.finish.missingDefault')} hideOptional>
                {(control) => (
                  <Select
                    {...control}
                    disabled={!canUpdateAssets}
                    value={effective.missing}
                    onValueChange={(v) =>
                      setDefaults((d) => ({ ...d, missing: v as FinishDefaults['missing'] }))
                    }
                    options={[
                      { value: 'ignore', label: t('stocktakes.finish.missingIgnore') },
                      { value: 'mark_lost', label: t('stocktakes.finish.missingLost') },
                    ]}
                  />
                )}
              </Field>
              <Field
                label={t('stocktakes.finish.unexpectedDefault')}
                hideOptional
                hint={t('stocktakes.finish.unexpectedHint')}
              >
                {(control) => (
                  <Select
                    {...control}
                    disabled={!canUpdateAssets || !stocktake.location_id}
                    value={effective.unexpected}
                    onValueChange={(v) =>
                      setDefaults((d) => ({ ...d, unexpected: v as FinishDefaults['unexpected'] }))
                    }
                    options={[
                      { value: 'ignore', label: t('stocktakes.finish.unexpectedIgnore') },
                      { value: 'move', label: t('stocktakes.finish.unexpectedMove') },
                    ]}
                  />
                )}
              </Field>
            </div>

            <section aria-label={t('stocktakes.finish.overrides')} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t('stocktakes.finish.overrides')}</h3>
              {variance.isLoading ? (
                <Skeleton className="h-8 w-full" />
              ) : overrides.length === 0 ? (
                <p className="text-base text-muted">{t('stocktakes.finish.noOverrides')}</p>
              ) : (
                <ul className="flex max-h-56 flex-col gap-1 overflow-auto">
                  {overrides.map(([id, action]) => {
                    const item = byId.get(id)!;
                    const tag = item.asset_tag ?? item.code ?? '';
                    return (
                      <li key={id} className="flex flex-wrap items-center gap-2">
                        <span className="min-w-24 font-tag text-sm">{tag}</span>
                        <span className="min-w-0 flex-1 truncate text-base">
                          {item.asset_name ?? ''}
                        </span>
                        <Select
                          size="sm"
                          aria-label={t('stocktakes.items.chooseLabel', { tag })}
                          value={action}
                          onValueChange={(v) => {
                            const next = new Map(plan);
                            next.set(id, v as Resolution);
                            onPlanChange(next);
                          }}
                          options={allowedActions(item, perms).map((a) => ({
                            value: a,
                            label: actionLabel(a),
                          }))}
                        />
                        <IconButton
                          icon={X}
                          size="icon-sm"
                          label={t('stocktakes.finish.remove', { tag })}
                          onClick={() => {
                            const next = new Map(plan);
                            next.delete(id);
                            onPlanChange(next);
                          }}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <p className="text-base font-medium" data-testid="finish-plan" aria-live="polite">
              {variance.isLoading
                ? t('stocktakes.finish.loading')
                : t('stocktakes.finish.plan', {
                    lost: summary.mark_lost,
                    moved: summary.move,
                    checkedIn: summary.check_in,
                    ignored: summary.ignore,
                  })}
              {!variance.isLoading && summary.ignore > 0
                ? ` ${t('stocktakes.finish.planIgnored', {
                    missing: summary.ignore_missing,
                    other: summary.ignore - summary.ignore_missing,
                  })}`
                : ''}
            </p>

            <Field label={t('stocktakes.finish.note')}>
              {(control) => (
                <Textarea
                  {...control}
                  rows={2}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
            {error ? <FormError message={errorText(error)} requestId={error.requestId} /> : null}
          </div>
        )}

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>
            {result ? t('common.close') : t('common.cancel')}
          </Button>
          {result ? null : (
            <Button
              variant="primary"
              loading={busy}
              disabled={variance.isLoading || !!variance.error}
              onClick={() => void submit()}
            >
              {t('stocktakes.finish.submit')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
