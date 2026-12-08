'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import {
  CalendarClock,
  ClockAlert,
  History,
  KeyRound,
  PackageMinus,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import { EXPIRING_DAYS, type DashboardCounts } from '@/lib/dashboard/api';
import {
  useDashboardActivity,
  useDashboardCounts,
  useDashboardExpiring,
  useDashboardLowStock,
  useDashboardOverdue,
} from '@/lib/dashboard/queries';
import { REPORT_PERMISSION } from '@/lib/reports/api';
import { routes } from '@/lib/routes';
import { useInView } from '@/lib/use-in-view';

const CARD = 'flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm';

/**
 * One widget of "At a glance" (M5-RPT-03): its own request, started only when the card is about to be
 * seen; a skeleton until then and while it loads, an error with a retry, or its content.
 */
function Widget<T>({
  id,
  title,
  icon: Icon,
  useData,
  className,
  footer,
  children,
}: {
  id: string;
  title: string;
  icon: typeof History;
  useData: (enabled: boolean) => UseQueryResult<T>;
  className?: string;
  footer?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const { t } = useI18n();
  const { ref, seen } = useInView<HTMLElement>();
  const query = useData(seen);
  const headingId = `widget-${id}-heading`;
  const loading = !seen || query.isPending;
  return (
    <section
      ref={ref}
      aria-labelledby={headingId}
      aria-busy={loading}
      data-testid={`widget-${id}`}
      className={cn(CARD, className)}
    >
      <h3 id={headingId} className="flex items-center gap-2 text-md font-semibold text-text">
        <Icon aria-hidden className="size-4 text-muted" />
        {title}
      </h3>
      {query.isError ? (
        <Banner
          tone="danger"
          action={
            <Button size="sm" onClick={() => void query.refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t('insights.loadFailed')}
        </Banner>
      ) : loading || query.data === undefined ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-3/4" />
          <span className="sr-only">{t('insights.loading')}</span>
        </div>
      ) : (
        children(query.data)
      )}
      {footer && !loading && !query.isError ? footer : null}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-1 text-base text-muted">{children}</p>;
}

function More({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return <p className="text-sm text-muted">{t('insights.more', { count })}</p>;
}

function FooterLink({
  href,
  children,
  label,
}: {
  href: string;
  children: ReactNode;
  label?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="w-fit rounded-sm text-sm text-primary-text underline underline-offset-2"
    >
      {children}
    </Link>
  );
}

/** A row of a list widget: a link with a main line, a second line and something on the right. */
function Row({
  href,
  primary,
  secondary,
  aside,
  tone = 'muted',
}: {
  href: string;
  primary: ReactNode;
  secondary?: ReactNode;
  aside?: ReactNode;
  tone?: 'muted' | 'warning' | 'danger';
}) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-sunken">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base font-medium text-text">{primary}</span>
          {secondary ? <span className="truncate text-sm text-muted">{secondary}</span> : null}
        </span>
        {aside ? (
          <span
            className={cn(
              'shrink-0 text-right text-sm font-medium tabular-nums',
              tone === 'danger'
                ? 'text-danger-text'
                : tone === 'warning'
                  ? 'text-warning-text'
                  : 'text-muted',
            )}
          >
            {aside}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** Counts as bars (the longest is full width), each a link to the asset list with that filter. */
function Bars({
  label,
  rows,
  other,
}: {
  label: string;
  rows: Array<{ key: string; name: string; count: number; href: string | null }>;
  other: number;
}) {
  const { t, formatNumber } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h4 className="text-sm font-semibold text-muted">{label}</h4>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => {
          const inner = (
            <>
              <span className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate text-text">
                  {row.name}
                  <span className="sr-only">: </span>
                </span>
                <span className="font-medium tabular-nums text-text">
                  {formatNumber(row.count)}
                </span>
              </span>
              <span
                aria-hidden
                className="block h-1.5 w-full overflow-hidden rounded-full bg-sunken"
              >
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${Math.max(2, (row.count / max) * 100)}%` }}
                />
              </span>
            </>
          );
          return (
            <li key={row.key}>
              {row.href ? (
                <Link
                  href={row.href}
                  className="flex flex-col gap-1 rounded-md px-1 py-1 hover:bg-sunken"
                >
                  {inner}
                </Link>
              ) : (
                <span className="flex flex-col gap-1 px-1 py-1">{inner}</span>
              )}
            </li>
          );
        })}
      </ul>
      {other > 0 ? (
        <p className="text-sm text-muted">
          {t('insights.counts.other')}: {formatNumber(other)}
        </p>
      ) : null}
    </div>
  );
}

function CountsBody({ data }: { data: DashboardCounts }) {
  const { t } = useI18n();
  if (data.total === 0) return <Empty>{t('insights.counts.empty')}</Empty>;
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
      <Bars
        label={t('insights.counts.status')}
        other={0}
        rows={data.by_status.map((s) => ({
          key: s.status_id,
          name: s.name,
          count: s.count,
          href: routes.assetsFiltered({ status: s.status_id }),
        }))}
      />
      <Bars
        label={t('insights.counts.category')}
        other={data.other.categories}
        rows={data.by_category.map((c) => ({
          key: c.category_id,
          name: c.name,
          count: c.count,
          href: routes.assetsFiltered({ category: c.category_id }),
        }))}
      />
      <Bars
        label={t('insights.counts.location')}
        other={data.other.locations}
        rows={data.by_location.map((l) => ({
          key: l.location_id ?? 'none',
          name: l.name ?? t('insights.counts.noPlace'),
          count: l.count,
          href: l.location_id ? routes.assetsFiltered({ location: l.location_id }) : null,
        }))}
      />
    </div>
  );
}

/**
 * "At a glance" (M5-RPT-03, ED-72): the fixed dashboard widgets under "Needs attention", each loaded
 * on its own when it scrolls into view: assets by status, category and place; warranties and
 * licences expiring in the next 30 days; overdue returns (check-outs and loans); recent activity; and
 * low stock. The server scopes every widget to what the caller may read; a link to the matching
 * report is offered to those who may run reports.
 */
export function DashboardWidgets() {
  const { t, formatDate, formatDateTime } = useI18n();
  const { can } = useAuth();
  const reports = can(REPORT_PERMISSION);
  const day = (date: string) => formatDate(`${date}T00:00:00Z`, { timeZone: 'UTC' });
  const reportLink = (key: string, name: string, filters?: Record<string, string>) =>
    reports ? (
      <FooterLink
        href={routes.reports(key, filters)}
        label={t('insights.openReportNamed', { name })}
      >
        {t('insights.openReport')}
      </FooterLink>
    ) : null;

  return (
    <section aria-labelledby="dashboard-insights" className="flex flex-col gap-3">
      <h2 id="dashboard-insights" className="text-lg font-semibold text-text">
        {t('insights.heading')}
      </h2>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3 xl:items-start">
        <Widget
          id="counts"
          className="xl:col-span-3"
          title={t('insights.counts.title')}
          icon={ShieldCheck}
          useData={useDashboardCounts}
          footer={reportLink('inventory', t('insights.counts.title'))}
        >
          {(data) => <CountsBody data={data} />}
        </Widget>

        <Widget
          id="expiring"
          title={t('insights.expiring.title', { days: EXPIRING_DAYS })}
          icon={CalendarClock}
          useData={useDashboardExpiring}
        >
          {(data) => (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <h4 className="text-sm font-semibold text-muted">
                  {t('insights.expiring.warranties')}
                </h4>
                {data.warranties.items.length === 0 ? (
                  <Empty>{t('insights.expiring.noWarranties')}</Empty>
                ) : (
                  <ul className="flex flex-col">
                    {data.warranties.items.map((w) => (
                      <Row
                        key={w.asset_id}
                        href={routes.assetView(w.asset_id)}
                        primary={<span className="font-tag">{w.asset_tag}</span>}
                        secondary={w.name}
                        tone={w.days_left <= 7 ? 'warning' : 'muted'}
                        aside={
                          <time dateTime={w.warranty_end} title={day(w.warranty_end)}>
                            {w.days_left === 0
                              ? t('insights.expiring.today')
                              : t('insights.expiring.daysLeft', { count: w.days_left })}
                          </time>
                        }
                      />
                    ))}
                  </ul>
                )}
                <More count={data.warranties.count - data.warranties.items.length} />
                {reportLink('warranty_expiry', t('insights.expiring.warranties'), {
                  within_days: String(data.days),
                })}
              </div>
              {data.licenses ? (
                <div className="flex flex-col gap-1" data-testid="widget-expiring-licenses">
                  <h4 className="flex items-center gap-1.5 text-sm font-semibold text-muted">
                    <KeyRound aria-hidden className="size-3.5" />
                    {t('insights.expiring.licenses')}
                  </h4>
                  {data.licenses.items.length === 0 ? (
                    <Empty>{t('insights.expiring.noLicenses')}</Empty>
                  ) : (
                    <ul className="flex flex-col">
                      {data.licenses.items.map((l) => (
                        <Row
                          key={l.license_id}
                          href={routes.licenseView(l.license_id)}
                          primary={l.name}
                          secondary={t('insights.expiring.seats', { count: l.seats })}
                          tone={l.days_left <= 7 ? 'warning' : 'muted'}
                          aside={
                            <time dateTime={l.expiration_date} title={day(l.expiration_date)}>
                              {l.days_left === 0
                                ? t('insights.expiring.today')
                                : t('insights.expiring.daysLeft', { count: l.days_left })}
                            </time>
                          }
                        />
                      ))}
                    </ul>
                  )}
                  <More count={data.licenses.count - data.licenses.items.length} />
                  {reportLink('license_expiry', t('insights.expiring.licenses'), {
                    within_days: String(data.days),
                  })}
                </div>
              ) : null}
            </div>
          )}
        </Widget>

        <Widget
          id="overdue"
          title={t('insights.overdue.title')}
          icon={ClockAlert}
          useData={useDashboardOverdue}
        >
          {(data) =>
            data.items.length === 0 ? (
              <Empty>{t('insights.overdue.empty')}</Empty>
            ) : (
              <div className="flex flex-col gap-1">
                <ul className="flex flex-col">
                  {data.items.map((o) => (
                    <Row
                      key={o.asset_id}
                      href={routes.assetView(o.asset_id)}
                      primary={
                        <>
                          <span className="font-tag">{o.asset_tag}</span>
                          {o.name ? (
                            <span className="font-normal text-muted"> {o.name}</span>
                          ) : null}
                        </>
                      }
                      secondary={`${o.loan ? t('insights.overdue.loan') : t('insights.overdue.checkout')}: ${
                        o.holder_name ?? t('insights.overdue.noHolder')
                      }`}
                      tone="danger"
                      aside={t('insights.overdue.daysOverdue', { count: o.days_overdue })}
                    />
                  ))}
                </ul>
                <More count={data.count - data.items.length} />
                {reports ? (
                  reportLink('loaners_overdue', t('insights.overdue.title'), { overdue: 'true' })
                ) : (
                  <FooterLink href={routes.assetsFiltered({ overdue: true })}>
                    {t('dashboard.viewAll')}
                  </FooterLink>
                )}
              </div>
            )
          }
        </Widget>

        <Widget
          id="activity"
          title={t('insights.activity.title')}
          icon={History}
          useData={useDashboardActivity}
        >
          {(data) =>
            data.items.length === 0 ? (
              <Empty>{t('insights.activity.empty')}</Empty>
            ) : (
              <ul className="flex flex-col">
                {data.items.map((event) => {
                  const typeKey =
                    `assetView.events.${event.event_type}` as 'assetView.events.created';
                  const typed = t(typeKey);
                  const what = typed === typeKey ? event.event_type.replace(/_/g, ' ') : typed;
                  return (
                    <Row
                      key={event.id}
                      href={routes.assetView(event.asset_id)}
                      primary={
                        <>
                          <span className="font-tag">{event.asset_tag}</span>{' '}
                          <span className="font-normal">{what}</span>
                        </>
                      }
                      secondary={[
                        event.summary,
                        event.actor_name
                          ? t('insights.activity.by', { name: event.actor_name })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      aside={<time dateTime={event.at}>{formatDateTime(event.at)}</time>}
                    />
                  );
                })}
              </ul>
            )
          }
        </Widget>

        <Widget
          id="low-stock"
          title={t('insights.lowStock.title')}
          icon={PackageMinus}
          useData={useDashboardLowStock}
        >
          {(data) =>
            data.items.length === 0 ? (
              <Empty>{t('insights.lowStock.empty')}</Empty>
            ) : (
              <div className="flex flex-col gap-1">
                <ul className="flex flex-col">
                  {data.items.map((item) => (
                    <Row
                      key={`${item.kind}-${item.id}`}
                      href={
                        item.kind === 'model'
                          ? routes.stockModel(item.id)
                          : routes.stockView(item.kind, item.id)
                      }
                      primary={item.name}
                      secondary={t(`insights.lowStock.kind.${item.kind}`)}
                      tone={item.quantity <= 0 ? 'danger' : 'warning'}
                      aside={t('insights.lowStock.level', {
                        count: item.quantity,
                        min: item.minimum,
                      })}
                    />
                  ))}
                </ul>
                <More count={data.count - data.items.length} />
              </div>
            )
          }
        </Widget>
      </div>
    </section>
  );
}
