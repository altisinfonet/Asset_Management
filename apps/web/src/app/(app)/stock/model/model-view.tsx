'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu, PackagePlus, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DetailCard } from '@/components/detail/detail-card';
import { DetailColumns } from '@/components/detail/detail-columns';
import { DetailList, type DetailRow } from '@/components/detail/detail-list';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { CountLink, ModelLowBadge } from '@/components/stock/model-stock-list';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { ActionDialog, type FieldErrors } from '@/components/w2/action-dialog';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { modelsApi } from '@/lib/registry/api';
import { useInvalidateLookups } from '@/lib/registry/queries';
import { routes } from '@/lib/routes';
import { COUNT_KEYS, modelStockApi, type ModelStock } from '@/lib/stock/model-stock';

/** A minimum as typed: '' = none, else a whole number from 0 to 100000 (`null` when it is not one). */
export function parseMinimum(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d{1,6}$/.test(trimmed)) return 'invalid';
  const value = Number(trimmed);
  return value <= 100_000 ? value : 'invalid';
}

/**
 * One model (M2-REG-04, ED-42) on `/stock/model?id=` (ADR-0002): its units by state (each number
 * opens the asset list with that filter) with the low-stock warning, next to them its minimum in
 * stock (edited by catalogue managers) and its details; "Receive units" for users who add assets.
 */
export function ModelView() {
  const { t } = useI18n();
  const id = useSearchParams().get('id');
  if (!id) {
    return (
      <>
        <PageTitle title={t('modelView.title')} />
        <EmptyState
          headingLevel="h1"
          icon={Cpu}
          title={t('modelView.noneSelected')}
          description={t('modelView.noneSelectedHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.stock('model')}>{t('modelView.backToList')}</Link>
            </Button>
          }
        />
      </>
    );
  }
  return <ModelStockView id={id} />;
}

function ModelStockView({ id }: { id: string }) {
  const { t, formatDate } = useI18n();
  const { can } = useAuth();
  const [minimumOpen, setMinimumOpen] = useState(false);
  const stock = useQuery({
    queryKey: ['model-stock', 'one', id],
    queryFn: () => modelStockApi.get(id),
    retry: false,
  });
  // the catalogue record: its ETag (If-Match of "Edit minimum") and the details the counts lack
  const model = useQuery({
    queryKey: ['model', id],
    queryFn: () => modelsApi.get(id),
    enabled: can('catalog:read'),
    retry: false,
  });

  if (stock.isLoading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <PageTitle title={t('modelView.title')} />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full max-w-3xl" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (stock.error || !stock.data) {
    const ui = getApi().toUiError(stock.error);
    return ui.kind === 'not_found' || ui.kind === 'forbidden' ? (
      <>
        <PageTitle title={t('modelView.notFoundTitle')} />
        <EmptyState
          headingLevel="h1"
          icon={Cpu}
          title={<span data-testid="model-not-found">{t('modelView.notFoundTitle')}</span>}
          description={t('modelView.notFoundHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.stock('model')}>{t('modelView.backToList')}</Link>
            </Button>
          }
        />
      </>
    ) : (
      <Banner
        tone="danger"
        title={t('modelView.loadFailed')}
        action={<Button onClick={() => void stock.refetch()}>{t('common.retry')}</Button>}
      >
        {t(ui.messageKey)}
      </Banner>
    );
  }

  const data = stock.data;
  const record = model.data?.value;
  const archived = !!record?.archived_at;
  const details: DetailRow[] = [
    {
      label: t('modelView.details.modelNumber'),
      value: data.model_number ? <span className="font-tag">{data.model_number}</span> : null,
    },
    {
      label: t('modelView.details.eol'),
      value: record?.eol_date
        ? formatDate(`${record.eol_date}T00:00:00Z`, { timeZone: 'UTC' })
        : null,
    },
    { label: t('modelView.details.notes'), value: record?.notes },
  ];
  const canSetMinimum = can('catalog:manage') && !archived;

  return (
    <>
      <PageTitle title={data.name} />
      <PageHeader
        title={data.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {data.low_stock ? <ModelLowBadge /> : null}
            <span>{data.category.name}</span>
            {data.manufacturer ? <span>{data.manufacturer.name}</span> : null}
            {archived ? <Badge tone="warning">{t('modelView.archivedBadge')}</Badge> : null}
          </span>
        }
        actions={
          can('asset:create') && !archived ? (
            <Button asChild variant="primary">
              <Link href={routes.stockReceive(id)}>
                <PackagePlus aria-hidden className="size-4" />
                {t('modelStock.receive')}
              </Link>
            </Button>
          ) : null
        }
      />

      <DetailColumns
        testId="model-overview"
        main={
          <DetailCard title={t('modelView.units')} className="gap-4">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {COUNT_KEYS.map((key) => (
                <div key={key} className="flex flex-col gap-0.5">
                  <dt className="text-sm text-muted">{t(`modelStock.columns.${key}`)}</dt>
                  <dd className="text-2xl font-semibold">
                    <CountLink
                      model={data}
                      count={key}
                      className="rounded-sm text-primary-text tabular-nums underline underline-offset-4"
                    />
                  </dd>
                </div>
              ))}
            </dl>
            {data.low_stock && data.min_in_stock !== null ? (
              <Banner tone="warning">
                <span data-testid="model-low-banner">
                  {t('modelView.lowStock', {
                    count: data.counts.in_stock,
                    min: data.min_in_stock,
                  })}
                </span>
              </Banner>
            ) : null}
          </DetailCard>
        }
        side={[
          <DetailCard key="minimum" title={t('modelView.minimum')}>
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={
                  data.min_in_stock === null ? 'text-base text-muted' : 'text-2xl font-semibold'
                }
                data-testid="model-minimum"
              >
                {data.min_in_stock === null ? t('modelView.noMinimum') : data.min_in_stock}
              </span>
              {canSetMinimum ? (
                <Button
                  size="sm"
                  aria-label={data.min_in_stock === null ? undefined : t('modelView.editMinimum')}
                  onClick={() => setMinimumOpen(true)}
                >
                  <Pencil aria-hidden className="size-4" />
                  {data.min_in_stock === null ? t('modelView.setMinimum') : t('common.edit')}
                </Button>
              ) : null}
            </div>
            <p className="text-sm text-muted">{t('modelView.minimumHint')}</p>
          </DetailCard>,
          <DetailCard key="details" title={t('modelView.details.heading')}>
            <DetailList
              rows={details}
              empty={model.isError ? t('modelView.loadFailed') : t('modelView.noDetails')}
              loading={can('catalog:read') && model.isPending}
            />
          </DetailCard>,
        ]}
      />

      <MinimumDialog
        open={minimumOpen}
        onOpenChange={setMinimumOpen}
        stock={data}
        etag={model.data?.etag}
      />
    </>
  );
}

/** "Edit minimum": `PATCH /v1/models/{id}` with `If-Match` from the model's ETag. */
function MinimumDialog({
  open,
  onOpenChange,
  stock,
  etag,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stock: ModelStock;
  etag: string | undefined;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const invalidateLookups = useInvalidateLookups();
  const [value, setValue] = useState('');

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('modelView.minimumDialog.title', { name: stock.name })}
      description={t('modelView.minimumDialog.description')}
      submitLabel={t('modelView.minimumDialog.submit')}
      onOpen={() => setValue(stock.min_in_stock === null ? '' : String(stock.min_in_stock))}
      validate={(): FieldErrors =>
        parseMinimum(value) === 'invalid'
          ? { min_in_stock: t('modelView.minimumDialog.error') }
          : {}
      }
      onSubmit={async () => {
        const minimum = parseMinimum(value);
        if (minimum === 'invalid') return;
        await modelsApi.update(stock.model_id, { min_in_stock: minimum }, etag);
        await Promise.all([
          client.invalidateQueries({ queryKey: ['model-stock'] }),
          client.invalidateQueries({ queryKey: ['model', stock.model_id] }),
          client.invalidateQueries({ queryKey: ['dashboard'] }),
          invalidateLookups(),
        ]);
        toast({
          variant: 'success',
          title:
            minimum === null
              ? t('modelView.minimumDialog.cleared')
              : t('modelView.minimumDialog.saved'),
        });
      }}
    >
      {({ errors }) => (
        <Field
          label={t('modelView.minimumDialog.label')}
          hint={t('modelView.minimumHint')}
          error={errors.min_in_stock}
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              inputMode="numeric"
              min={0}
              max={100000}
              step={1}
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="w-40"
            />
          )}
        </Field>
      )}
    </ActionDialog>
  );
}
