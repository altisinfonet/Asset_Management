'use client';

import { FileText, ListChecks, MapPin, Receipt } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ReceiptStatus } from '@/components/custody/receipt-status';
import { DetailCard } from '@/components/detail/detail-card';
import { DetailList, type DetailRow } from '@/components/detail/detail-list';
import { StatusBadge, type StateType as BadgeStateType } from '@/components/ui/badge';
import { useI18n } from '@/i18n';
import { isOverdue } from '@/lib/custody/helpers';
import { formatValue } from '@/lib/registry/custom-fields';
import type { Lookups } from '@/lib/registry/queries';
import type { Asset } from '@/lib/registry/types';
import { routes } from '@/lib/routes';

/** The status of an asset as a badge: admin-chosen name, colour and icon from the state type. */
export function AssetStatusBadge({ asset, lookups }: { asset: Asset; lookups: Lookups }) {
  const label = lookups.statusById.get(asset.status_id);
  const name = label?.name ?? asset.status?.name;
  const type = (label?.state_type ?? asset.status?.state_type) as BadgeStateType | undefined;
  return type ? <StatusBadge type={type} label={name} /> : <span>{name ?? ''}</span>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">
        {children || <span className="text-muted">{'-'}</span>}
      </dd>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-muted">{title}</h3>
      <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-3 gap-y-2 text-base">
        {children}
      </dl>
    </section>
  );
}

/**
 * Read-only view of an asset's fields in the sections of the wireframe (WEB-05): details,
 * purchase and the custom fields of its category. Used by the quick-view drawer of the list; the
 * asset page shows them as cards (`AssetDetailCards`, `AssetWhereAndWho`).
 */
export function AssetDetails({ asset, lookups }: { asset: Asset; lookups: Lookups }) {
  const i18n = useI18n();
  const { t, formatDate, formatCurrency } = i18n;
  const model = lookups.modelById.get(asset.model_id ?? '');
  const manufacturer = model?.manufacturer_id
    ? lookups.manufacturerById.get(model.manufacturer_id)
    : undefined;
  const customFields = lookups.fieldsFor(asset.category_id);
  const assignment = asset.current_assignment;
  const date = (value?: string | null) =>
    value ? formatDate(`${value}T00:00:00Z`, { timeZone: 'UTC' }) : '';
  const cost = asset.purchase_cost
    ? formatCurrency(asset.purchase_cost.amount_minor / 100, asset.purchase_cost.currency)
    : '';

  return (
    <div className="flex flex-col gap-6">
      <Section title={t('assetView.sections.details')}>
        <Row label={t('assets.columns.category')}>
          {lookups.categoryById.get(asset.category_id)?.name}
        </Row>
        <Row label={t('assets.columns.model')}>
          {model ? `${manufacturer ? `${manufacturer.name} ` : ''}${model.name}` : ''}
        </Row>
        <Row label={t('assets.columns.status')}>
          <AssetStatusBadge asset={asset} lookups={lookups} />
        </Row>
        <Row label={t('custody.assignee')}>
          {assignment ? (
            assignment.target_type === 'person' ? (
              <Link
                href={routes.personView(assignment.target_id)}
                className="rounded-sm text-primary-text underline underline-offset-2"
              >
                {assignment.target_name}
              </Link>
            ) : (
              assignment.target_name
            )
          ) : (
            ''
          )}
        </Row>
        <Row label={t('custody.dueBack')}>
          {assignment?.expected_return ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {date(assignment.expected_return)}
              {isOverdue(assignment) ? <StatusBadge type="overdue" /> : null}
            </span>
          ) : (
            ''
          )}
        </Row>
        <Row label={t('assets.columns.serial')}>
          {asset.serial ? <span className="font-tag">{asset.serial}</span> : ''}
        </Row>
        <Row label={t('assets.columns.location')}>{lookups.locationLabel(asset.location_id)}</Row>
        <Row label={t('assets.columns.department')}>
          {lookups.departmentById.get(asset.department_id ?? '')?.name}
        </Row>
        <Row label={t('assetForm.notes')}>{asset.notes}</Row>
      </Section>
      <Section title={t('assetView.sections.purchase')}>
        <Row label={t('assetForm.purchaseDate')}>{date(asset.purchase_date)}</Row>
        <Row label={t('assetForm.cost')}>{cost}</Row>
        <Row label={t('assetForm.vendor')}>
          {lookups.vendorById.get(asset.vendor_id ?? '')?.name}
        </Row>
        <Row label={t('assetForm.orderNumber')}>{asset.order_number}</Row>
        <Row label={t('assetForm.warrantyEnd')}>{date(asset.warranty_end)}</Row>
      </Section>
      {customFields.length > 0 ? (
        <Section
          title={t('assetView.sections.customFields', {
            category: lookups.categoryById.get(asset.category_id)?.name ?? '',
          })}
        >
          {customFields.map((def) => (
            <Row key={def.id} label={def.label}>
              {formatValue(def, asset.custom_data?.[def.key], i18n)}
            </Row>
          ))}
        </Section>
      ) : null}
    </div>
  );
}

/**
 * The main column of the asset page (WEB-05, layout of 2026-12-23): Details, Purchase and the
 * fields of the category as cards. Only fields with a value are listed; the status and the serial
 * are in the page header, the location and the holder in "Where and who". `editHref` (people who
 * may edit) adds an "Add them" link to a section without values.
 */
export function AssetDetailCards({
  asset,
  lookups,
  editHref,
}: {
  asset: Asset;
  lookups: Lookups;
  editHref?: string;
}) {
  const i18n = useI18n();
  const { t, formatDate, formatCurrency } = i18n;
  const model = lookups.modelById.get(asset.model_id ?? '');
  const manufacturer = model?.manufacturer_id
    ? lookups.manufacturerById.get(model.manufacturer_id)
    : undefined;
  const customFields = lookups.fieldsFor(asset.category_id);
  const category = lookups.categoryById.get(asset.category_id)?.name ?? '';
  const date = (value?: string | null) =>
    value ? formatDate(`${value}T00:00:00Z`, { timeZone: 'UTC' }) : '';
  const cost = asset.purchase_cost
    ? formatCurrency(asset.purchase_cost.amount_minor / 100, asset.purchase_cost.currency)
    : '';
  const addThem = editHref ? { href: editHref, label: t('assetView.addThem') } : undefined;

  return (
    <>
      <DetailCard
        title={t('assetView.sections.details')}
        icon={FileText}
        testId="asset-details-card"
      >
        <DetailList
          emptyTestId="asset-details-empty"
          empty={t('assetView.empty.details')}
          emptyLink={addThem}
          loading={lookups.loading}
          rows={[
            { label: t('assets.columns.category'), value: category },
            {
              label: t('assets.columns.model'),
              value: model ? `${manufacturer ? `${manufacturer.name} ` : ''}${model.name}` : '',
            },
            {
              label: t('assets.columns.department'),
              value: lookups.departmentById.get(asset.department_id ?? '')?.name ?? '',
            },
            { label: t('assetForm.notes'), value: asset.notes ?? '' },
          ]}
        />
      </DetailCard>
      <DetailCard
        title={t('assetView.sections.purchase')}
        icon={Receipt}
        testId="asset-purchase-card"
      >
        <DetailList
          emptyTestId="asset-purchase-empty"
          empty={t('assetView.empty.purchase')}
          emptyLink={addThem}
          loading={lookups.loading}
          rows={[
            { label: t('assetForm.purchaseDate'), value: date(asset.purchase_date) },
            { label: t('assetForm.cost'), value: cost },
            {
              label: t('assetForm.vendor'),
              value: lookups.vendorById.get(asset.vendor_id ?? '')?.name ?? '',
            },
            { label: t('assetForm.orderNumber'), value: asset.order_number ?? '' },
            { label: t('assetForm.warrantyEnd'), value: date(asset.warranty_end) },
          ]}
        />
      </DetailCard>
      {customFields.length > 0 ? (
        <DetailCard
          title={t('assetView.sections.customFields', { category })}
          icon={ListChecks}
          testId="asset-fields-card"
        >
          <DetailList
            emptyTestId="asset-fields-empty"
            empty={t('assetView.empty.customFields')}
            emptyLink={addThem}
            loading={lookups.loading}
            rows={customFields.map((def) => ({
              key: def.id,
              label: def.label,
              value: formatValue(def, asset.custom_data?.[def.key], i18n),
            }))}
          />
        </DetailCard>
      ) : null}
    </>
  );
}

/** "Where and who": the location, then the holder with the due date, or "Not checked out". */
export function AssetWhereAndWho({ asset, lookups }: { asset: Asset; lookups: Lookups }) {
  const { t, formatDate } = useI18n();
  const assignment = asset.current_assignment;
  const location = lookups.locationLabel(asset.location_id);
  const rows: DetailRow[] = [{ label: t('assets.columns.location'), value: location }];
  if (assignment) {
    rows.push({
      label: t('custody.assignee'),
      testId: 'asset-holder',
      value:
        assignment.target_type === 'person' ? (
          <Link
            href={routes.personView(assignment.target_id)}
            className="rounded-sm text-primary-text underline underline-offset-2"
          >
            {assignment.target_name}
          </Link>
        ) : (
          (assignment.target_name ?? '')
        ),
    });
    if (assignment.expected_return) {
      rows.push({
        label: t('custody.dueBack'),
        value: (
          <span className="inline-flex flex-wrap items-center gap-2">
            {formatDate(`${assignment.expected_return}T00:00:00Z`, { timeZone: 'UTC' })}
            {isOverdue(assignment) ? <StatusBadge type="overdue" /> : null}
          </span>
        ),
      });
    }
  }
  return (
    <DetailCard title={t('assetView.sections.whereAndWho')} icon={MapPin} testId="asset-where-card">
      <DetailList rows={rows} />
      {assignment && assignment.acceptance_state !== 'not_required' ? (
        <ReceiptStatus assignmentId={assignment.assignment_id} />
      ) : null}
      {assignment ? null : (
        <p className="text-base text-muted" data-testid="asset-not-held">
          {t('assetView.notCheckedOut')}
        </p>
      )}
    </DetailCard>
  );
}
