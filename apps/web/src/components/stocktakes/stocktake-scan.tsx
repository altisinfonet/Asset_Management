'use client';

import { CircleAlert, CircleCheck, CircleHelp, Info, ScanLine } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { LocationPicker } from '@/components/registry/location-picker';
import { CameraScanButton, type CameraScanResult } from '@/components/scan/camera-scan';
import { useScanTarget } from '@/components/scan/scan-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { beep } from '@/lib/scan/beep';
import { cn } from '@/lib/cn';
import { stocktakesApi, type Stocktake, type StocktakeScanResult } from '@/lib/stocktakes/api';

type Feedback = { tone: 'success' | 'info' | 'warning' | 'danger'; text: string };

const TONE_CLASS: Record<Feedback['tone'], string> = {
  success: 'border-success bg-success-subtle text-success-text',
  info: 'border-info bg-info-subtle text-info-text',
  warning: 'border-warning bg-warning-subtle text-warning-text',
  danger: 'border-danger bg-danger-subtle text-danger-text',
};
const TONE_ICON = {
  success: CircleCheck,
  info: Info,
  warning: CircleHelp,
  danger: CircleAlert,
} as const;

function newKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The sentence for a scan's answer (also what a screen reader hears). */
export function scanFeedback(
  t: ReturnType<typeof useI18n>['t'],
  result: StocktakeScanResult,
): Feedback {
  const { item } = result;
  const tag = item.asset_tag ?? item.code ?? '';
  const name = item.asset_name ?? '';
  if (result.outcome === 'unknown') {
    return { tone: 'danger', text: t('stocktakes.scan.unknown', { code: item.code ?? '' }) };
  }
  if (result.duplicate && result.outcome === 'found') {
    return { tone: 'info', text: t('stocktakes.scan.again', { tag, name }) };
  }
  if (result.outcome === 'unexpected' && item.unexpected_reason === 'checked_out') {
    return {
      tone: 'warning',
      text: t('stocktakes.scan.checkedOut', {
        tag,
        name,
        holder: item.checked_out?.holder_name ?? t('stocktakes.items.someone'),
      }),
    };
  }
  if (result.outcome === 'unexpected' && item.unexpected_reason === 'in_place') {
    return {
      tone: 'warning',
      text: t('stocktakes.scan.inPlace', { tag, name, place: item.expected_location_name ?? '' }),
    };
  }
  if (result.outcome === 'unexpected') {
    return {
      tone: 'warning',
      text: item.expected_location_name
        ? t('stocktakes.scan.unexpected', { tag, name, place: item.expected_location_name })
        : t('stocktakes.scan.unexpectedNoPlace', { tag, name }),
    };
  }
  if (item.misplaced) {
    return {
      tone: 'warning',
      text: t('stocktakes.scan.foundElsewhere', {
        tag,
        name,
        place: item.expected_location_name ?? '',
      }),
    };
  }
  return { tone: 'success', text: t('stocktakes.scan.found', { tag, name }) };
}

/**
 * "Scan or type tag to confirm" (WEB-18, design system W23): every code sent on Enter is one scan
 * with a fresh `Idempotency-Key` (a resent scan is never counted twice). The answer is shown inline
 * and announced; a short beep confirms it (never the only signal). A keyboard-wedge scanner works
 * here and anywhere on the page while nothing else has focus. "Counting in" names the room when a
 * building is counted room by room.
 */
export function StocktakeScan({
  stocktake,
  onScanned,
  onClosed,
}: {
  stocktake: Stocktake;
  onScanned: (result: StocktakeScanResult) => void;
  /** The stocktake was closed meanwhile (409): the page reads it again. */
  onClosed: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [where, setWhere] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const byRoom = !!stocktake.location_id && stocktake.include_sublocations;

  /** One scan of this stocktake, typed, wedge-scanned or read by the camera: the same path for all. */
  const send = async (raw: string): Promise<CameraScanResult | undefined> => {
    const code = raw.trim();
    if (!code) return undefined;
    try {
      const result = await stocktakesApi.scan(
        stocktake.id,
        { code, ...(where ? { location_id: where } : {}) },
        newKey(),
      );
      const next = scanFeedback(t, result);
      setFeedback(next);
      beep(next.tone === 'success' || next.tone === 'info' ? 'ok' : 'error');
      onScanned(result);
      return { ok: next.tone !== 'danger', message: next.text, tone: next.tone };
    } catch (err) {
      const ui = getApi().toUiError(err);
      beep('error');
      const text =
        ui.code === 'stocktake-closed'
          ? t('stocktakes.scan.closed')
          : t('stocktakes.scan.failed', { reason: uiErrorText(t, ui) });
      setFeedback({ tone: 'danger', text });
      if (ui.code === 'stocktake-closed') onClosed();
      return { ok: false, message: text };
    }
  };

  // a scanner's burst while nothing editable has focus is a scan of this stocktake
  useScanTarget(async (code) => {
    await send(code);
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text;
    setText('');
    void send(value);
    input.current?.focus();
  };

  const Icon = feedback ? TONE_ICON[feedback.tone] : null;
  return (
    <section
      aria-label={t('stocktakes.scan.label')}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3"
    >
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3" role="search">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
          <label htmlFor="stocktake-scan" className="text-base font-medium">
            {t('stocktakes.scan.label')}
          </label>
          <div className="relative flex items-center">
            <ScanLine
              aria-hidden
              className="pointer-events-none absolute start-2.5 size-4 text-muted"
            />
            <Input
              ref={input}
              id="stocktake-scan"
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={text}
              placeholder={t('stocktakes.scan.placeholder')}
              aria-describedby="stocktake-scan-hint"
              onChange={(event) => setText(event.target.value)}
              className="ps-8 font-tag"
            />
          </div>
        </div>
        {byRoom ? (
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
            <label htmlFor="stocktake-where" className="text-base font-medium">
              {t('stocktakes.scan.where')}
            </label>
            <LocationPicker
              id="stocktake-where"
              value={where}
              onChange={setWhere}
              clearable
              placeholder={t('stocktakes.scan.wherePlaceholder')}
            />
          </div>
        ) : null}
        <Button type="submit">{t('stocktakes.scan.submit')}</Button>
        {/* M3-WEB-01: counting with the camera keeps scanning, the same label once per moment */}
        <CameraScanButton continuous onCode={send} />
      </form>
      <p id="stocktake-scan-hint" className="text-sm text-muted">
        {t('stocktakes.scan.hint')}
      </p>
      <div
        role="status"
        aria-live="polite"
        data-testid="stocktake-scan-result"
        className={cn(
          'flex min-h-10 items-start gap-2 rounded-md border p-2 text-base',
          feedback ? TONE_CLASS[feedback.tone] : 'border-border text-muted',
        )}
      >
        {Icon ? <Icon aria-hidden className="mt-0.5 size-4 shrink-0" /> : null}
        <span className="min-w-0 break-words">
          {feedback ? (
            <>
              <span className="sr-only">{t('stocktakes.scan.lastResult')}: </span>
              {feedback.text}
            </>
          ) : (
            t('stocktakes.scan.none')
          )}
        </span>
      </div>
    </section>
  );
}
