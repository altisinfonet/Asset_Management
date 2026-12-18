'use client';

import { Table2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { yTicks } from '@/lib/reports/overview';

const HEIGHT = 180;
const PAD = { top: 12, right: 12, bottom: 28, left: 48 };

export interface UsageChartSeries {
  key: string;
  name: string;
  /** one value per point; null = nothing to show (no requests that hour) */
  values: Array<number | null>;
  color: string;
}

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

/** Approximate width of an axis label at 11 px (the SVG is not measured: tests and the first render have no layout). */
const LABEL_CHAR_PX = 6.6;
/** Space kept between two axis labels. */
const LABEL_GAP_PX = 12;

/**
 * The indexes of the time labels to draw under a chart without any two overlapping: the first (anchored at its start)
 * and the last (anchored at its end) always, and between them labels at an even step, each kept only if its box
 * clears the labels already kept and the last one. The box of a label depends on its anchor (start, middle or end).
 */
export function axisLabels(labels: string[], x: (i: number) => number): number[] {
  const n = labels.length;
  if (n === 0) return [];
  if (n === 1) return [0];
  const widthOf = (i: number) => (labels[i]?.length ?? 0) * LABEL_CHAR_PX;
  const box = (i: number): [number, number] => {
    const w = widthOf(i);
    if (i === 0) return [x(i), x(i) + w];
    if (i === n - 1) return [x(i) - w, x(i)];
    return [x(i) - w / 2, x(i) + w / 2];
  };
  const widest = Math.max(...labels.map((_, i) => widthOf(i)));
  const span = Math.max(1, x(n - 1) - x(0));
  const perStep = span / (n - 1);
  const every = Math.max(1, Math.ceil((widest + LABEL_GAP_PX) / perStep));
  const last = box(n - 1);
  const kept: number[] = [0];
  let edge = box(0)[1];
  for (let i = every; i < n - 1; i += every) {
    const [from, to] = box(i);
    if (from >= edge + LABEL_GAP_PX && to + LABEL_GAP_PX <= last[0]) {
      kept.push(i);
      edge = to;
    }
  }
  // the last label only when it clears the first (a very narrow chart shows the first alone)
  if (last[0] >= box(0)[1] + LABEL_GAP_PX) kept.push(n - 1);
  return kept;
}

/**
 * One chart of an organisation's Usage page (M6-TOPS-03, ED-96): a line per series over the hours or days of the
 * period, a legend with each series' total or highest value (identity never by colour alone), the value of every
 * series at the pointer or, on the focused chart, with the arrow keys (announced), and "Show the numbers": the same
 * data as a table. Plain SVG drawn at the card's width like the Reports overview's charts (no chart library, nothing
 * inline for the Content Security Policy); the time axis runs left to right in every language.
 */
export function UsageChart({
  title,
  intervalText,
  labels,
  longLabels,
  series,
  format,
  latency = false,
  testId,
}: {
  title: string;
  /** "By hour (UTC)" */
  intervalText: string;
  /** short labels of the points for the axis */
  labels: string[];
  /** full labels of the points (readout and table) */
  longLabels: string[];
  series: UsageChartSeries[];
  format: (value: number) => string;
  /** a duration chart: the legend shows the highest value, not a total */
  latency?: boolean;
  testId: string;
}) {
  const { t } = useI18n();
  const headingId = useId();
  const { ref, width } = useWidth<HTMLDivElement>(560);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const n = labels.length;
  const c = 'operatorUsage.detail.charts';

  const numbers = (s: UsageChartSeries) => s.values.filter((v): v is number => v !== null);
  const total = (s: UsageChartSeries) => numbers(s).reduce((a, v) => a + v, 0);
  const highest = (s: UsageChartSeries) => Math.max(0, ...numbers(s));
  const max = Math.max(1, ...series.map(highest));
  const ticks = yTicks(max);
  const top = ticks.at(-1)!;
  const plotW = Math.max(40, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  // a gap where there is nothing to show (a null value) instead of a line through zero
  const path = (values: Array<number | null>) => {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const xLabels = axisLabels(labels, x);

  const valueText = (v: number | null | undefined) =>
    v === null || v === undefined ? t('operatorUsage.detail.none') : format(v);
  const readout = (i: number) =>
    t(`${c}.point`, {
      time: longLabels[i] ?? '',
      values: series.map((s) => `${s.name} ${valueText(s.values[i])}`).join(', '),
    });
  const summary = t(`${c}.summary`, {
    name: title,
    interval: intervalText,
    series: series
      .map((s) =>
        latency
          ? t(`${c}.seriesSummaryLatency`, { name: s.name, max: format(highest(s)) })
          : t(`${c}.seriesSummary`, {
              name: s.name,
              total: format(total(s)),
              max: format(highest(s)),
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

  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-md font-semibold text-text">
          {title}
        </h3>
        <span className="text-sm text-muted">{intervalText}</span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <svg aria-hidden width="16" height="8" className="shrink-0">
              <line
                x1="0"
                y1="4"
                x2="16"
                y2="4"
                stroke={s.color}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            <span className="text-text">{s.name}</span>
            <span className="font-medium tabular-nums text-text">
              {format(latency ? highest(s) : total(s))}
            </span>
          </li>
        ))}
      </ul>
      <div
        ref={ref}
        role="group"
        tabIndex={0}
        aria-label={summary}
        aria-describedby={`${headingId}-readout`}
        data-testid={`${testId}-plot`}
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
                {format(v)}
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
              {labels[i]}
            </text>
          ))}
          {series.map((s) => (
            <path
              key={s.key}
              d={path(s.values)}
              fill="none"
              stroke={s.color}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {active !== null ? (
            <>
              <line
                x1={x(active)}
                x2={x(active)}
                y1={PAD.top}
                y2={PAD.top + plotH}
                stroke="var(--color-border-strong)"
                strokeWidth="1"
              />
              {series.map((s) =>
                s.values[active] === null || s.values[active] === undefined ? null : (
                  <circle
                    key={`dot-${s.key}`}
                    cx={x(active)}
                    cy={y(s.values[active]!)}
                    r="4"
                    fill={s.color}
                    stroke="var(--color-surface)"
                    strokeWidth="2"
                  />
                ),
              )}
            </>
          ) : null}
        </svg>
      </div>
      <p id={`${headingId}-readout`} aria-live="polite" className="min-h-5 text-sm text-muted">
        {active !== null ? readout(active) : ''}
      </p>
      <div>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={table}
          onClick={() => setTable((v) => !v)}
          data-testid={`${testId}-toggle`}
        >
          <Table2 aria-hidden className="size-4" />
          {table ? t(`${c}.hideTable`) : t(`${c}.showTable`)}
        </Button>
      </div>
      {table ? (
        // a scrolling region is reachable by keyboard (axe scrollable-region-focusable)
        <div
          className="max-h-72 overflow-auto rounded-md border border-border"
          tabIndex={0}
          role="region"
          aria-label={title}
        >
          <table className="w-full text-sm" data-testid={`${testId}-table`}>
            <caption className="sr-only">{title}</caption>
            <thead className="sticky top-0 bg-sunken">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t(`${c}.time`)}
                </th>
                {series.map((s) => (
                  <th key={s.key} scope="col" className="px-3 py-2 text-end font-medium">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {longLabels.map((label, i) => (
                <tr key={label} className={cn('border-t border-border')}>
                  <th scope="row" className="px-3 py-1.5 text-start font-normal">
                    {label}
                  </th>
                  {series.map((s) => (
                    <td key={s.key} className="px-3 py-1.5 text-end tabular-nums">
                      {valueText(s.values[i])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
