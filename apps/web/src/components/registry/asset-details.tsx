'use client';

import { FileText, ListChecks, MapPin, Receipt, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { StatusBadge, type StateType as BadgeStateType } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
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
 * A section of the asset page as a card: the style of "Book value" and "Licences" (border, surface,
 * rounded, the same padding and heading).
 */
export function AssetCard({
  title,
  icon: Icon,
  testId,
  children,
}: {
  title: string;
  icon: LucideIcon;
  testId?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold text-text">
        <Icon aria-hidden className="size-4" />
        {title}
      </h2>
      {children}
    </section>
  );
}

type Field = { label: string; value: ReactNode; testId?: string };

/** The fields that have a value, as a list; a field without a value is not listed. */
function FieldList({ fields }: { fields: Field[] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,11rem)_1fr] gap-x-3 gap-y-2 text-base">
      {fields.map((field) => (
        <FieldRow key={field.label} field={field} />
      ))}
    </dl>
  );
}

function FieldRow({ field }: { field: Field }) {
  return (
    <>
      <dt className="text-muted">{field.label}</dt>
      <dd className="min-w-0 break-words" data-testid={field.testId}>
        {field.value}
      </dd>
    </>
  );
}

const filled = (fields: Field[]) =>
  fields.filter((f) => f.value !== '' && f.value !== null && f.value !== undefined);

/** The fields with a value, or one muted line with an "Add them" link for people who may edit. */
function FieldsOrEmpty({
  fields,
  empty,
  editHref,
  testId,
  loading,
}: {
  fields: Field[];
  empty: string;
  editHref?: string;
  testId: string;
  /** The names (category, model, vendor...) are still loading: no "empty" verdict yet. */
  loading: boolean;
}) {
  const { t } = useI18n();
  if (loading) return <Skeleton className="h-16 w-full" />;
  const shown = filled(fields);
  if (shown.length > 0) return <FieldList fields={shown} />;
  return (
    <p className="text-base text-muted" data-testid={testId}>
      {empty}
      {editHref ? (
        <>
          {' '}
          <Link
            href={editHref}
            className="rounded-sm text-primary-text underline underline-offset-2"
          >
            {t('assetView.addThem')}
          </Link>
        </>
      ) : null}
    </p>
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

  return (
    <>
      <AssetCard
        title={t('assetView.sections.details')}
        icon={FileText}
        testId="asset-details-card"
      >
        <FieldsOrEmpty
          testId="asset-details-empty"
          empty={t('assetView.empty.details')}
          editHref={editHref}
          loading={lookups.loading}
          fields={[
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
      </AssetCard>
      <AssetCard
        title={t('assetView.sections.purchase')}
        icon={Receipt}
        testId="asset-purchase-card"
      >
        <FieldsOrEmpty
          testId="asset-purchase-empty"
          empty={t('assetView.empty.purchase')}
          editHref={editHref}
          loading={lookups.loading}
          fields={[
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
      </AssetCard>
      {customFields.length > 0 ? (
        <AssetCard
          title={t('assetView.sections.customFields', { category })}
          icon={ListChecks}
          testId="asset-fields-card"
        >
          <FieldsOrEmpty
            testId="asset-fields-empty"
            empty={t('assetView.empty.customFields')}
            editHref={editHref}
            loading={lookups.loading}
            fields={customFields.map((def) => ({
              label: def.label,
              value: formatValue(def, asset.custom_data?.[def.key], i18n),
            }))}
          />
        </AssetCard>
      ) : null}
    </>
  );
}

/** "Where and who": the location, then the holder with the due date, or "Not checked out". */
export function AssetWhereAndWho({ asset, lookups }: { asset: Asset; lookups: Lookups }) {
  const { t, formatDate } = useI18n();
  const assignment = asset.current_assignment;
  const location = lookups.locationLabel(asset.location_id);
  const fields: Field[] = [{ label: t('assets.columns.location'), value: location }];
  if (assignment) {
    fields.push({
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
      fields.push({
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
  const shown = filled(fields);
  return (
    <AssetCard title={t('assetView.sections.whereAndWho')} icon={MapPin} testId="asset-where-card">
      {shown.length > 0 ? <FieldList fields={shown} /> : null}
      {assignment ? null : (
        <p className="text-base text-muted" data-testid="asset-not-held">
          {t('assetView.notCheckedOut')}
        </p>
      )}
    </AssetCard>
  );
}
