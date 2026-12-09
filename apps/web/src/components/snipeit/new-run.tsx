'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, PlugZap } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import {
  snipeApi,
  snipeKeys,
  type SnipeItObject,
  type SnipeItRunCreate,
  type SnipeItTestResult,
} from '@/lib/snipeit/api';
import { snipeErrorText, type SnipeErrorText } from '@/lib/snipeit/error-text';
import {
  defaultLabel,
  durationText,
  looksLikeUrl,
  normaliseBaseUrl,
  SNIPE_OBJECTS,
  testFailureText,
} from '@/lib/snipeit/helpers';
import { RunStepper } from './run-stepper';

type Mode = 'saved' | 'new';

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'done'; result: SnipeItTestResult }
  | { status: 'error'; error: SnipeErrorText };

/** The outcome of a connection test in plain words: the asset count and the time, or what is wrong. */
export function TestOutcome({ state }: { state: TestState }) {
  const { t, formatNumber } = useI18n();
  if (state.status === 'idle') return null;
  if (state.status === 'testing') {
    return (
      <p role="status" className="text-base text-muted">
        {t('snipeit.test.testing')}
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <FormError
        message={state.error.message}
        requestId={state.error.requestId}
        details={state.error.details}
      />
    );
  }
  const { result } = state;
  if (!result.ok) {
    return (
      <Banner tone="danger" title={t('snipeit.test.failedTitle')}>
        <span data-testid="snipeit-test-result">{testFailureText(t, result)}</span>
      </Banner>
    );
  }
  return (
    <Banner tone="success">
      <span data-testid="snipeit-test-result" className="flex flex-col gap-1">
        <span>
          {result.assets_total === null
            ? t('snipeit.test.okNoCount')
            : t('snipeit.test.ok', {
                count: result.assets_total,
                assets: formatNumber(result.assets_total),
              })}
        </span>
        {result.estimate ? (
          <span>
            {t('snipeit.test.estimate', { duration: durationText(t, result.estimate.minutes) })}
          </span>
        ) : null}
      </span>
    </Banner>
  );
}

/**
 * A new Snipe-IT import (M5-SNIPE-04), the steps before there is a run: connect (a saved connection, or
 * an address and API token, optionally saved for repeat imports; the token is never shown back) with a
 * connection test, then what to import with the optional history and files and their time. Start
 * creates the run and goes to its screen, which follows it from there.
 */
export function NewRun({ preselected }: { preselected: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const client = useQueryClient();
  const connections = useQuery({
    queryKey: snipeKeys.connections(),
    queryFn: () => snipeApi.listConnections(),
  });
  const saved = connections.data ?? [];

  const [step, setStep] = useState<'connect' | 'choose'>('connect');
  const [modeChoice, setMode] = useState<Mode | null>(preselected ? 'saved' : null);
  const mode: Mode = modeChoice ?? (saved.length > 0 ? 'saved' : 'new');
  const [connectionChoice, setConnectionId] = useState<string | null>(preselected);
  const connectionId =
    connectionChoice && saved.some((c) => c.id === connectionChoice)
      ? connectionChoice
      : (saved[0]?.id ?? null);
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [save, setSave] = useState(false);
  const [label, setLabel] = useState('');
  const [errors, setErrors] = useState<{ address?: string; token?: string; saved?: string }>({});
  const [test, setTest] = useState<TestState>({ status: 'idle' });

  const [objects, setObjects] = useState<Set<SnipeItObject>>(() => new Set(SNIPE_OBJECTS));
  const [history, setHistory] = useState(false);
  const [files, setFiles] = useState(false);
  const [objectsError, setObjectsError] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<SnipeErrorText | null>(null);

  const estimate = test.status === 'done' && test.result.ok ? test.result.estimate : null;

  const resetTest = () => setTest({ status: 'idle' });

  const validate = (): boolean => {
    const next: typeof errors = {};
    if (mode === 'saved') {
      if (!connectionId) next.saved = t('snipeit.connect.chooseSaved');
    } else {
      if (!baseUrl.trim()) next.address = t('snipeit.connect.addressRequired');
      else if (!looksLikeUrl(baseUrl)) next.address = t('snipeit.connect.addressInvalid');
      if (!token.trim()) next.token = t('snipeit.connect.tokenRequired');
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const runTest = async () => {
    if (!validate()) return;
    setTest({ status: 'testing' });
    try {
      const result =
        mode === 'saved'
          ? await snipeApi.testConnection(connectionId!)
          : await snipeApi.test({ base_url: normaliseBaseUrl(baseUrl), token: token.trim() });
      setTest({ status: 'done', result });
      if (mode === 'saved') void client.invalidateQueries({ queryKey: snipeKeys.connections() });
    } catch (err) {
      setTest({ status: 'error', error: snipeErrorText(t, err, t('snipeit.test.callFailed')) });
    }
  };

  const start = async () => {
    if (objects.size === 0) {
      setObjectsError(true);
      return;
    }
    setStarting(true);
    setStartError(null);
    const what = {
      objects: SNIPE_OBJECTS.filter((o) => objects.has(o)),
      include_history: history,
      include_files: files,
    };
    const body: SnipeItRunCreate =
      mode === 'saved'
        ? { connection_id: connectionId!, ...what }
        : {
            connection: {
              base_url: normaliseBaseUrl(baseUrl),
              token: token.trim(),
              save,
              ...(save ? { label: label.trim() || defaultLabel(baseUrl) } : {}),
            },
            ...what,
          };
    try {
      const run = await snipeApi.createRun(body);
      void client.invalidateQueries({ queryKey: snipeKeys.all });
      router.replace(routes.snipeitRun(run.id));
    } catch (err) {
      setStartError(snipeErrorText(t, err, t('snipeit.choose.startFailed')));
      setStarting(false);
    }
  };

  const toggle = (object: SnipeItObject, on: boolean) => {
    setObjectsError(false);
    setObjects((current) => {
      const next = new Set(current);
      if (on) next.add(object);
      else next.delete(object);
      return next;
    });
  };

  if (step === 'choose') {
    return (
      <>
        <RunStepper step="choose" />
        <section aria-labelledby="snipeit-choose-heading" className="flex max-w-3xl flex-col gap-5">
          <h2 id="snipeit-choose-heading" className="text-lg font-semibold text-text">
            {t('snipeit.choose.heading')}
          </h2>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-base font-semibold text-text">
              {t('snipeit.choose.legend')}
            </legend>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setObjects(new Set(SNIPE_OBJECTS));
                  setObjectsError(false);
                }}
              >
                {t('snipeit.choose.all')}
              </Button>
              <Button size="sm" onClick={() => setObjects(new Set())}>
                {t('snipeit.choose.none')}
              </Button>
            </div>
            <ul className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 md:grid-cols-3">
              {SNIPE_OBJECTS.map((object) => (
                <li key={object}>
                  <Checkbox
                    label={t(`snipeit.objects.${object}`)}
                    checked={objects.has(object)}
                    onCheckedChange={(value) => toggle(object, value === true)}
                  />
                </li>
              ))}
            </ul>
            {objectsError ? (
              <p role="alert" className="text-sm text-danger-text">
                {t('snipeit.choose.needOne')}
              </p>
            ) : null}
            <p className="text-sm text-muted">{t('snipeit.choose.dependencies')}</p>
          </fieldset>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-base font-semibold text-text">
              {t('snipeit.choose.extrasLegend')}
            </legend>
            <div className="flex flex-col gap-1">
              <Checkbox
                label={t('snipeit.choose.history')}
                checked={history}
                onCheckedChange={(value) => setHistory(value === true)}
                aria-describedby="snipeit-history-hint"
              />
              <p id="snipeit-history-hint" className="pl-6 text-sm text-muted">
                {estimate
                  ? t('snipeit.choose.historyHint', {
                      duration: durationText(t, estimate.history_minutes),
                    })
                  : t('snipeit.choose.historyHintNoEstimate')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <Checkbox
                label={t('snipeit.choose.files')}
                checked={files}
                onCheckedChange={(value) => setFiles(value === true)}
                aria-describedby="snipeit-files-hint"
              />
              <p id="snipeit-files-hint" className="pl-6 text-sm text-muted">
                {estimate
                  ? t('snipeit.choose.filesHint', {
                      duration: durationText(t, estimate.files_minutes),
                    })
                  : t('snipeit.choose.filesHintNoEstimate')}
              </p>
            </div>
          </fieldset>

          {estimate ? (
            <p className="text-base text-text" data-testid="snipeit-estimate">
              {t('snipeit.choose.estimate', {
                duration: durationText(
                  t,
                  estimate.minutes +
                    (history ? estimate.history_minutes : 0) +
                    (files ? estimate.files_minutes : 0),
                ),
              })}
            </p>
          ) : null}
          {startError ? (
            <FormError
              message={startError.message}
              requestId={startError.requestId}
              details={startError.details}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setStep('connect')}>
              <ArrowLeft aria-hidden className="size-4" />
              {t('snipeit.choose.back')}
            </Button>
            <Button variant="primary" loading={starting} onClick={() => void start()}>
              {t('snipeit.choose.start')}
            </Button>
          </div>
          <p className="text-sm text-muted">{t('snipeit.choose.note')}</p>
        </section>
      </>
    );
  }

  return (
    <>
      <RunStepper step="connect" />
      <section aria-labelledby="snipeit-connect-heading" className="flex max-w-2xl flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 id="snipeit-connect-heading" className="text-lg font-semibold text-text">
            {t('snipeit.connect.heading')}
          </h2>
          <p className="text-base text-muted">{t('snipeit.connect.intro')}</p>
        </div>

        {saved.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-base font-semibold text-text">
              {t('snipeit.connect.modeLabel')}
            </legend>
            {(['saved', 'new'] as const).map((option) => (
              <label
                key={option}
                className={cn('flex min-h-6 cursor-pointer items-center gap-2 text-base text-text')}
              >
                <input
                  type="radio"
                  name="snipeit-connection-mode"
                  value={option}
                  checked={mode === option}
                  onChange={() => {
                    setMode(option);
                    setErrors({});
                    resetTest();
                  }}
                  className="size-4 shrink-0 accent-primary"
                />
                {option === 'saved' ? t('snipeit.connect.modeSaved') : t('snipeit.connect.modeNew')}
              </label>
            ))}
          </fieldset>
        ) : null}

        {mode === 'saved' && saved.length > 0 ? (
          <Field label={t('snipeit.connect.savedLabel')} error={errors.saved} required>
            {(control) => (
              <select
                {...control}
                value={connectionId ?? ''}
                onChange={(event) => {
                  setConnectionId(event.target.value);
                  resetTest();
                }}
                className="min-h-(--size-control) w-full rounded-md border border-border-strong bg-surface px-3 text-md text-text sm:text-base"
              >
                {saved.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {t('snipeit.connect.savedOption', {
                      name: connection.label,
                      address: connection.base_url,
                    })}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : (
          <>
            <Field
              label={t('snipeit.connect.address')}
              hint={t('snipeit.connect.addressHint')}
              error={errors.address}
              required
            >
              {(control) => (
                <Input
                  {...control}
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  placeholder="https://snipe.example.com"
                  value={baseUrl}
                  invalid={!!errors.address}
                  onChange={(event) => {
                    setBaseUrl(event.target.value);
                    resetTest();
                  }}
                />
              )}
            </Field>
            <Field
              label={t('snipeit.connect.token')}
              hint={t('snipeit.connect.tokenHint')}
              error={errors.token}
              required
            >
              {(control) => (
                <Input
                  {...control}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={token}
                  invalid={!!errors.token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    resetTest();
                  }}
                />
              )}
            </Field>
            <div className="flex flex-col gap-1">
              <Checkbox
                label={t('snipeit.connect.save')}
                checked={save}
                onCheckedChange={(value) => setSave(value === true)}
                aria-describedby="snipeit-save-hint"
              />
              <p id="snipeit-save-hint" className="pl-6 text-sm text-muted">
                {t('snipeit.connect.saveHint')}
              </p>
            </div>
            {save ? (
              <Field label={t('snipeit.connect.label')} hint={t('snipeit.connect.labelHint')}>
                {(control) => (
                  <Input
                    {...control}
                    maxLength={100}
                    placeholder={baseUrl && looksLikeUrl(baseUrl) ? defaultLabel(baseUrl) : ''}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                )}
              </Field>
            ) : null}
          </>
        )}

        <div aria-live="polite" className="flex flex-col gap-2">
          <TestOutcome state={test} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            loading={test.status === 'testing'}
            disabled={mode === 'saved' && connections.isPending}
            onClick={() => void runTest()}
          >
            <PlugZap aria-hidden className="size-4" />
            {t('snipeit.connect.test')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (validate()) setStep('choose');
            }}
          >
            {t('snipeit.connect.next')}
            <ArrowRight aria-hidden className="size-4" />
          </Button>
        </div>
      </section>
    </>
  );
}
