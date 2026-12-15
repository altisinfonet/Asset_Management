'use client';

import { Download, Table2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import {
  chartCsv,
  chartHasData,
  downloadText,
  seriesColor,
  yTicks,
  type OverviewChart,
  type OverviewSeriesKey,
  type ReportOverview,
} from '@/lib/reports/overview';

const HEIGHT = 200;
const PAD = { top: 12, right: 12, bottom: 28, left: 40 };

/** The width of an element, followed as it resizes (a fallback before the first measure and in tests). */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * One activity chart of the Reports overview: a line per series the caller may read, the previous period of the same
 * length as a faint dashed line of the same colour, a legend with each series' total (identity never by colour
 * alone), a crosshair with every series' value on hover, and the same readout with the arrow keys on the focused chart
 * (announced). "Show the numbers" opens the table of the chart; "Download CSV" saves it. Hand-made SVG (no chart
 * library), drawn at the card's own width so lines and text keep their size on a phone. The colours are the design
 * system's chart tokens (light and dark).
 */
export function ActivityChart({
  chart,
  overview,
  title,
  className,
}: {
  chart: OverviewChart;
  overview: ReportOverview;
  title: string;
  className?: string;
}) {
  const { t, formatNumber, formatDate } = useI18n();
  const headingId = useId();
  const { ref, width } = useWidth<HTMLDivElement>(560);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const buckets = overview.buckets;
  const n = buckets.length;
  const name = (key: OverviewSeriesKey) => t(`reports.overview.charts.series.${key}`);
  const intervalText = t(
    overview.interval === 'day'
      ? 'reports.overview.charts.byDay'
      : overview.interval === 'week'
        ? 'reports.overview.charts.byWeek'
        : 'reports.overview.charts.byMonth',
  );
  // calendar days of the organisation (ED-84), not shifted; short on the axis, in full in the readout and the table
  const day = (date: string, long = false) =>
    formatDate(
      `${date}T00:00:00Z`,
      long
        ? { timeZone: 'UTC' }
        : {
            timeZone: 'UTC',
            dateStyle: undefined,
            ...(overview.interval === 'month'
              ? { month: 'short', year: '2-digit' }
              : { day: 'numeric', month: 'short' }),
          },
    );
  const bucketLabel = (i: number) => {
    const b = buckets[i]!;
    return b.start === b.end ? day(b.start, true) : `${day(b.start, true)} - ${day(b.end, true)}`;
  };
  const hasData = chartHasData(chart);

  const max = Math.max(1, ...chart.series.flatMap((s) => [...s.values, ...s.previous]));
  const ticks = yTicks(max);
  const top = ticks.at(-1)!;
  const plotW = Math.max(40, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const path = (values: number[]) =>
    values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  // x labels that fit side by side: about one per 72 px, always the first and the last
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 72))));
  const xLabels = buckets
    .map((_, i) => i)
    .filter((i) => i % every === 0 && (n - 1 - i >= every / 2 || i === n - 1));
  if (!xLabels.includes(n - 1)) xLabels.push(n - 1);

  const readout = (i: number) =>
    t('reports.overview.charts.point', {
      date: bucketLabel(i),
      values: chart.series
        .map(
          (s) =>
            `${name(s.key)} ${formatNumber(s.values[i] ?? 0)} (${t('reports.overview.charts.previous')} ${formatNumber(s.previous[i] ?? 0)})`,
        )
        .join(', '),
    });
  const summary = t('reports.overview.charts.summary', {
    name: `${title}, ${intervalText}`,
    series: chart.series
      .map((s) =>
        t('reports.overview.charts.seriesSummary', {
          name: name(s.key),
          total: formatNumber(s.total),
          previous: formatNumber(s.previous_total),
        }),
      )
      .join('; '),
  });

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left - PAD.left;
    const i = n <= 1 ? 0 : Math.round((px / plotW) * (n - 1));
    setActive(Math.min(n - 1, Math.max(0, i)));
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    if (event.key in step) {
      event.preventDefault();
      setActive((i) =>
        Math.min(n - 1, Math.max(0, (i ?? (step[event.key]! > 0 ? -1 : n)) + step[event.key]!)),
      );
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActive(event.key === 'Home' ? 0 : n - 1);
    } else if (event.key === 'Escape') {
      setActive(null);
    }
  };

  const download = () => {
    const csv = chartCsv(overview, chart, {
      start: t('reports.overview.range.from'),
      end: t('reports.overview.range.to'),
      series: name,
      previous: t('reports.overview.charts.previous'),
    });
    downloadText(`overview-${chart.key}-${overview.from}-${overview.to}.csv`, csv);
  };

  const tipLeft = active === null ? 0 : x(active);
  return (
    <section
      aria-labelledby={headingId}
      data-testid={`overview-chart-${chart.key}`}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-md font-semibold text-text">
          {title}
        </h3>
        <span className="text-sm text-muted">{intervalText}</span>
      </div>

      {!hasData ? (
        <p className="py-6 text-base text-muted" data-testid={`overview-chart-${chart.key}-empty`}>
          {t('reports.overview.charts.empty')}
        </p>
      ) : (
        <>
          <ul
            className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm"
            aria-label={t('reports.overview.charts.heading')}
          >
            {chart.series.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <svg aria-hidden width="16" height="8" className="shrink-0">
                  <line
                    x1="0"
                    y1="4"
                    x2="16"
                    y2="4"
                    stroke={seriesColor(chart.key, s.key)}
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
                <span className="text-text">{name(s.key)}</span>
                <span className="font-medium tabular-nums text-text">{formatNumber(s.total)}</span>
              </li>
            ))}
            <li className="flex items-center gap-1.5 text-muted">
              <svg aria-hidden width="16" height="8" className="shrink-0">
                <line
                  x1="0"
                  y1="4"
                  x2="16"
                  y2="4"
                  stroke="var(--color-muted)"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              </svg>
              {t('reports.overview.charts.previousLegend')}
            </li>
          </ul>

          <div
            ref={ref}
            role="group"
            tabIndex={0}
            aria-label={summary}
            aria-describedby={`${headingId}-readout`}
            data-testid={`overview-chart-${chart.key}-plot`}
            onPointerMove={pick}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive((i) => i ?? n - 1)}
            onBlur={() => setActive(null)}
            onKeyDown={keys}
            className="relative w-full touch-pan-y rounded-md"
          >
            {/* rtl-ignore: the time axis runs left to right (oldest on the left) in every language; `direction` keeps the
                axis labels anchored where they are drawn (docs/engineering/translations.md, "Right to left") */}
            <svg
              direction="ltr"
              aria-hidden
              width={width}
              height={HEIGHT}
              viewBox={`0 0 ${width} ${HEIGHT}`}
              className="block h-auto max-w-full overflow-visible"
            >
              {ticks.map((v) => (
                <g key={v}>
                  <line
                    x1={PAD.left}
                    x2={PAD.left + plotW}
                    y1={y(v)}
                    y2={y(v)}
                    stroke="var(--color-border)"
                    strokeWidth="1"
                  />
                  <text
                    x={PAD.left - 6}
                    y={y(v)}
                    dy="0.32em"
                    textAnchor="end"
                    className="fill-muted text-[11px] tabular-nums"
                  >
                    {formatNumber(v, { notation: v >= 10_000 ? 'compact' : 'standard' })}
                  </text>
                </g>
              ))}
              {xLabels.map((i) => (
                <text
                  key={i}
                  x={x(i)}
                  y={HEIGHT - 8}
                  textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}
                  className="fill-muted text-[11px]"
                >
                  {day(buckets[i]!.start)}
                </text>
              ))}
              {/* the previous period under the current one */}
              {chart.series.map((s) => (
                <path
                  key={`prev-${s.key}`}
                  d={path(s.previous)}
                  fill="none"
                  stroke={seriesColor(chart.key, s.key)}
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                  strokeLinejoin="round"
                />
              ))}
              {chart.series.map((s) => (
                <path
                  key={s.key}
                  d={path(s.values)}
                  fill="none"
                  stroke={seriesColor(chart.key, s.key)}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
              {active !== null ? (
                <line
                  x1={x(active)}
                  x2={x(active)}
                  y1={PAD.top}
                  y2={PAD.top + plotH}
                  stroke="var(--color-border-strong)"
                  strokeWidth="1"
                />
              ) : null}
              {chart.series.map((s) => {
                const i = active ?? n - 1;
                if (active === null && n > 1) {
                  // the end dot only
                  return (
                    <circle
                      key={`dot-${s.key}`}
                      cx={x(n - 1)}
                      cy={y(s.values[n - 1] ?? 0)}
                      r="4"
                      fill={seriesColor(chart.key, s.key)}
                      stroke="var(--color-surface)"
                      strokeWidth="2"
                    />
                  );
                }
                return (
                  <circle
                    key={`dot-${s.key}`}
                    cx={x(i)}
                    cy={y(s.values[i] ?? 0)}
                    r="4"
                    fill={seriesColor(chart.key, s.key)}
                    stroke="var(--color-surface)"
                    strokeWidth="2"
                  />
                );
              })}
            </svg>
            {active !== null ? (
              <div
                aria-hidden
                data-testid={`overview-chart-${chart.key}-tooltip`}
                className="pointer-events-none absolute top-1 z-10 min-w-40 max-w-[16rem] rounded-md border border-border bg-surface px-3 py-2 text-sm shadow-md"
                style={
                  tipLeft > width / 2
                    ? { right: Math.max(0, width - tipLeft + 8) }
                    : { left: Math.min(width - 160, tipLeft + 8) }
                }
              >
                <p className="mb-1 text-xs text-muted">{bucketLabel(active)}</p>
                <ul className="flex flex-col gap-0.5">
                  {chart.series.map((s) => (
                    <li key={s.key} className="flex items-center gap-2">
                      <span
                        className="h-0.5 w-3 shrink-0 rounded-full"
                        style={{ background: seriesColor(chart.key, s.key) }}
                      />
                      <span className="font-semibold tabular-nums text-text">
                        {formatNumber(s.values[active] ?? 0)}
                      </span>
                      <span className="truncate text-muted">{name(s.key)}</span>
                      <span className="ms-auto ps-2 text-xs tabular-nums text-muted">
                        {formatNumber(s.previous[active] ?? 0)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p id={`${headingId}-readout`} className="sr-only" aria-live="polite">
              {active !== null ? readout(active) : ''}
            </p>
          </div>
        </>
      )}

      <div className="flex flex-wrap gap-2">
        {hasData ? (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={table}
            aria-controls={`${headingId}-table`}
            onClick={() => setTable((v) => !v)}
          >
            <Table2 aria-hidden className="size-4" />
            {table
              ? t('reports.overview.charts.hideTable')
              : t('reports.overview.charts.showTable')}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={download}
          aria-label={t('reports.overview.charts.downloadNamed', { name: title })}
        >
          <Download aria-hidden className="size-4" />
          {t('reports.overview.charts.download')}
        </Button>
      </div>

      {table && hasData ? (
        <div
          id={`${headingId}-table`}
          role="region"
          tabIndex={0}
          aria-label={t('reports.overview.charts.tableCaption', {
            name: title,
            interval: intervalText,
          })}
          className="max-h-80 overflow-auto rounded-md border border-border"
        >
          <table className="w-full text-sm" data-testid={`overview-chart-${chart.key}-table`}>
            <caption className="sr-only">
              {t('reports.overview.charts.tableCaption', { name: title, interval: intervalText })}
            </caption>
            <thead className="sticky top-0 bg-sunken text-start text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {t('reports.overview.charts.bucket')}
                </th>
                {chart.series.map((s) => (
                  <th key={s.key} scope="col" className="px-3 py-2 text-end font-semibold">
                    {name(s.key)}
                    <span className="block text-xs font-normal">
                      {t('reports.overview.charts.previous')}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buckets.map((b, i) => (
                <tr key={b.start} className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 text-start font-normal whitespace-nowrap">
                    {bucketLabel(i)}
                  </th>
                  {chart.series.map((s) => (
                    <td key={s.key} className="px-3 py-1.5 text-end tabular-nums">
                      {formatNumber(s.values[i] ?? 0)}
                      <span className="block text-xs text-muted">
                        {formatNumber(s.previous[i] ?? 0)}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t border-border font-semibold">
                <th scope="row" className="px-3 py-1.5 text-start">
                  {t('reports.overview.charts.total')}
                </th>
                {chart.series.map((s) => (
                  <td key={s.key} className="px-3 py-1.5 text-end tabular-nums">
                    {formatNumber(s.total)}
                    <span className="block text-xs font-normal text-muted">
                      {formatNumber(s.previous_total)}
                    </span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
