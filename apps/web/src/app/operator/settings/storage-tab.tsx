'use client';

import { Check, CircleCheck, CircleX, Copy, Hourglass } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { copyText } from '@/lib/clipboard';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import {
  operatorSettingsApi,
  type StorageAccount,
  type StorageSettings,
  type Tab,
} from '@/lib/operator/settings';
import { runBrowserStep, takeResume, waitForPolicy } from '@/lib/operator/storage-test';
import {
  CodeDialog,
  LastChange,
  secretHint,
  SettingsCard,
  TabPlaceholder,
  useSettingsTab,
  type CodeAction,
  type FieldErrors,
  type SessionEnded,
} from './settings-common';

type Provider = StorageAccount['provider'];
type Steps = NonNullable<StorageSettings['draft']>['steps'];
type StepName = keyof Steps;
type StepCode = NonNullable<Steps['server']['code']>;
/** What the page is doing for the test. */
type Phase = 'preparing' | 'server' | 'browser';

/** Names of products: the same in every language. */
const PROVIDERS: Record<Provider, string> = { r2: 'Cloudflare R2', s3: 'Amazon S3' };
/** The company that processes the data then. */
const COMPANIES: Record<Provider, string> = { r2: 'Cloudflare', s3: 'Amazon' };
/** Amazon's regions, with Amazon's own names; one that is not here can still be in use (it is added to the list). */
const REGIONS: Array<[string, string]> = [
  ['ap-south-1', 'Mumbai'],
  ['ap-south-2', 'Hyderabad'],
  ['ap-southeast-1', 'Singapore'],
  ['ap-southeast-2', 'Sydney'],
  ['ap-southeast-3', 'Jakarta'],
  ['ap-northeast-1', 'Tokyo'],
  ['ap-northeast-2', 'Seoul'],
  ['ap-northeast-3', 'Osaka'],
  ['me-central-1', 'UAE'],
  ['me-south-1', 'Bahrain'],
  ['af-south-1', 'Cape Town'],
  ['eu-central-1', 'Frankfurt'],
  ['eu-central-2', 'Zurich'],
  ['eu-west-1', 'Ireland'],
  ['eu-west-2', 'London'],
  ['eu-west-3', 'Paris'],
  ['eu-north-1', 'Stockholm'],
  ['eu-south-1', 'Milan'],
  ['eu-south-2', 'Spain'],
  ['ca-central-1', 'Canada Central'],
  ['us-east-1', 'N. Virginia'],
  ['us-east-2', 'Ohio'],
  ['us-west-1', 'N. California'],
  ['us-west-2', 'Oregon'],
  ['sa-east-1', 'São Paulo'],
];
const MUMBAI = 'ap-south-1';

const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const ACCESS_KEY = /^[A-Za-z0-9_-]{3,128}$/;
const SECRET = /^[\x21-\x7e]{8,200}$/;

const ERROR_OF = {
  'wrong-key': 'wrongKey',
  'no-bucket': 'noBucket',
  'wrong-region': 'wrongRegion',
  'not-allowed': 'notAllowed',
  unreachable: 'unreachable',
  failed: 'failed',
  'upload-blocked': 'uploadBlocked',
  'download-blocked': 'downloadBlocked',
  'not-confirmed': 'notConfirmed',
  'files-not-compared': 'notCompared',
} as const satisfies Record<Exclude<StepCode, 'files-missing'>, string>;

interface Form {
  provider: Provider;
  bucket: string;
  access_key_id: string;
  secret_key: string;
  account_id: string;
  jurisdiction: 'default' | 'eu';
  region: string;
}

/** The account being edited: the draft, else the one in use, else an empty one. */
function formOf(s: StorageSettings): Form {
  const account = s.draft ?? s.in_force;
  return {
    provider: account?.provider ?? (s.server.provider === 'r2' ? 'r2' : 's3'),
    bucket: account?.bucket ?? '',
    access_key_id: account?.access_key_id ?? '',
    secret_key: '',
    account_id: account?.account_id ?? '',
    jurisdiction: account?.jurisdiction ?? 'default',
    region: account?.region ?? MUMBAI,
  };
}

/** Operator console -> Settings -> Storage (ED-102): which bucket customers' files are in. */
export function StorageTab() {
  const { tab, setTab, failed, reload, sessionEnded } = useSettingsTab(operatorSettingsApi.storage);
  if (!tab) return <TabPlaceholder failed={failed} reload={reload} />;
  return (
    <Account
      // a saved change starts the form from what is stored; a test (a new version, no change) leaves it alone
      key={`${tab.settings.source}:${tab.settings.updated_at}`}
      tab={tab}
      onChanged={setTab}
      reload={reload}
      sessionEnded={sessionEnded}
    />
  );
}

function Account({
  tab,
  onChanged,
  reload,
  sessionEnded,
}: {
  tab: Tab<StorageSettings>;
  onChanged: (tab: Tab<StorageSettings>) => void;
  reload: () => void;
  sessionEnded: SessionEnded;
}) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { settings, etag } = tab;
  const { draft, in_force: inForce, server, read_only: readOnly } = settings;
  const [initial] = useState(() => formOf(settings));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [action, setAction] = useState<CodeAction | null>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = (Object.keys(form) as Array<keyof Form>).some((k) => form[k] !== initial[k]);

  const stored = (draft ?? inForce)?.secret_key;
  // the server asks the key again when anything else changes
  const sameAccount = (Object.keys(form) as Array<keyof Form>).every(
    (k) => k === 'secret_key' || form[k].trim() === initial[k],
  );
  const named = (provider: StorageSettings['server']['provider']) =>
    provider === 'r2' || provider === 's3'
      ? PROVIDERS[provider]
      : t('operatorSettings.storage.otherProvider');
  const inUse = inForce ?? server;
  const typedBucket = form.bucket.trim();
  const otherProvider = form.provider !== inUse.provider;
  const otherBucket =
    typedBucket !== '' &&
    (sameAccount && draft ? !draft.same_bucket : otherProvider || typedBucket !== inUse.bucket);

  const change = (title: string, text: string, label: string, done: string) => {
    return (run: (code: string) => Promise<Tab<StorageSettings>>) =>
      setAction({
        title,
        text,
        label,
        run: async (code) => {
          const next = await run(code);
          toast({ variant: 'success', title: done });
          onChanged(next);
        },
      });
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: FieldErrors = {};
    const bucket = typedBucket;
    const account_id = form.account_id.trim();
    const access_key_id = form.access_key_id.trim();
    const secret_key = form.secret_key.trim();
    if (!BUCKET.test(bucket)) found.bucket = t('operatorSettings.storage.bucketInvalid');
    if (form.provider === 'r2' && !ACCOUNT_ID.test(account_id))
      found.account_id = t('operatorSettings.storage.accountIdInvalid');
    if (!ACCESS_KEY.test(access_key_id))
      found.access_key_id = t('operatorSettings.storage.accessKeyInvalid');
    if (secret_key ? !SECRET.test(secret_key) : !stored?.set)
      found.secret_key = t('operatorSettings.storage.secretInvalid');
    else if (!secret_key && !sameAccount)
      found.secret_key = t('operatorSettings.storage.secretAgain');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    change(
      t('operatorSettings.storage.saveTitle'),
      t('operatorSettings.storage.saveText'),
      t('operatorSettings.storage.save'),
      t('operatorSettings.storage.saved'),
    )((code) => {
      const shared = { bucket, access_key_id, ...(secret_key ? { secret_key } : {}), code };
      return operatorSettingsApi.saveStorageDraft(
        etag,
        form.provider === 'r2'
          ? { provider: 'r2', ...shared, account_id, jurisdiction: form.jurisdiction }
          : { provider: 's3', ...shared, region: form.region },
      );
    });
  };

  const shown = useRef(false);
  /** `resumed`: this page has just loaded itself again, so its policy allows the new address. */
  const test = async (resumed: boolean) => {
    if (!draft) return;
    try {
      // the server's own address is in the policy of every page
      if (!resumed && draft.address !== server.address) {
        setPhase('preparing');
        const ready = await waitForPolicy(draft.address, () => shown.current);
        if (ready === 'left') return;
        if (ready === 'reload') {
          window.location.reload();
          return;
        }
        if (ready === 'late') {
          toast({
            variant: 'danger',
            title: t('operatorSettings.storage.testNotDone'),
            description: t('operatorSettings.storage.late'),
          });
          setPhase(null);
          return;
        }
      }
      setPhase('server');
      let next = await operatorSettingsApi.testStorage(etag);
      onChanged(next);
      const forBrowser = next.settings.browser_test;
      if (forBrowser) {
        setPhase('browser');
        const result = await runBrowserStep(forBrowser);
        next = await operatorSettingsApi.reportStorageBrowserTest(next.etag, result);
        onChanged(next);
      }
      toast(
        next.settings.can_switch_on
          ? { variant: 'success', title: t('operatorSettings.storage.testOk') }
          : {
              variant: 'danger',
              title: t('operatorSettings.storage.testNotOk'),
              description: t('operatorSettings.storage.testNotOkText'),
            },
      );
      setPhase(null);
    } catch (err) {
      const ui = toOperatorError(err);
      if (sessionEnded(ui)) return;
      toast({
        variant: 'danger',
        title: t('operatorSettings.storage.testNotDone'),
        description: ui.status === 412 ? t('operatorSettings.stale') : uiErrorText(t, ui),
        requestId: ui.requestId,
      });
      if (ui.status === 412) reload();
      setPhase(null);
    }
  };

  useEffect(() => {
    shown.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page loaded itself again to do exactly this
    if (draft && takeResume(draft.address)) void test(true);
    return () => {
      shown.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the tab opens
  }, []);

  const field = (name: 'bucket' | 'access_key_id' | 'secret_key' | 'account_id') => ({
    name,
    value: form[name],
    onChange: (e: { target: { value: string } }) => set({ [name]: e.target.value }),
    autoComplete: 'off',
    dir: 'ltr' as const,
    spellCheck: false,
  });
  const regions = REGIONS.some(([code]) => code === form.region)
    ? REGIONS
    : [[form.region, ''] as [string, string], ...REGIONS];
  const testing = phase !== null;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard id="storage-in-use" title={t('operatorSettings.storage.inUse')}>
        {settings.key_readable ? null : (
          <Banner tone="danger">{t('operatorSettings.storage.keyUnreadable')}</Banner>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-base font-medium">
              {inForce
                ? t('operatorSettings.storage.fromConsole')
                : t('operatorSettings.storage.fromServer')}
            </p>
            <p className="text-base wrap-anywhere text-muted">
              {inUse.bucket
                ? t('operatorSettings.storage.where', {
                    bucket: inUse.bucket,
                    provider: named(inUse.provider),
                  })
                : t('operatorSettings.storage.serverDisk')}
            </p>
          </div>
          {inForce && !readOnly ? (
            <Button
              disabled={testing}
              onClick={() =>
                change(
                  t('operatorSettings.storage.useServerTitle'),
                  t('operatorSettings.storage.useServerText'),
                  t('operatorSettings.storage.useServer'),
                  t('operatorSettings.storage.useServerDone'),
                )((code) => operatorSettingsApi.useServerStorage(etag, code))
              }
            >
              {t('operatorSettings.storage.useServer')}
            </Button>
          ) : null}
        </div>
        <LastChange at={settings.updated_at} by={settings.updated_by} />
      </SettingsCard>

      {readOnly ? null : (
        <>
          <SettingsCard
            id="storage-account"
            title={t('operatorSettings.storage.heading')}
            description={
              inForce && !draft
                ? t('operatorSettings.storage.editsCopy')
                : t('operatorSettings.storage.steps')
            }
          >
            <form
              className="flex flex-col gap-4"
              noValidate
              aria-labelledby="storage-account"
              onSubmit={save}
            >
              <fieldset disabled={testing} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={t('operatorSettings.storage.provider')} hideOptional>
                  {(control) => (
                    <Select
                      name="provider"
                      value={form.provider}
                      disabled={testing}
                      onValueChange={(value) => set({ provider: value as Provider })}
                      options={(['r2', 's3'] as const).map((value) => ({
                        value,
                        label: PROVIDERS[value],
                      }))}
                      {...control}
                    />
                  )}
                </Field>
                <Field
                  label={t('operatorSettings.storage.bucket')}
                  hint={t('operatorSettings.storage.bucketHint')}
                  required
                  error={errors.bucket}
                >
                  {(control) => <Input {...field('bucket')} maxLength={63} {...control} />}
                </Field>
                {form.provider === 'r2' ? (
                  <>
                    <Field
                      label={t('operatorSettings.storage.accountId')}
                      hint={t('operatorSettings.storage.accountIdHint')}
                      required
                      error={errors.account_id}
                    >
                      {(control) => <Input {...field('account_id')} {...control} />}
                    </Field>
                    <Field
                      label={t('operatorSettings.storage.jurisdiction')}
                      hint={t('operatorSettings.storage.jurisdictionHint')}
                      hideOptional
                    >
                      {(control) => (
                        <Select
                          name="jurisdiction"
                          value={form.jurisdiction}
                          disabled={testing}
                          onValueChange={(value) =>
                            set({ jurisdiction: value as Form['jurisdiction'] })
                          }
                          options={[
                            {
                              value: 'default',
                              label: t('operatorSettings.storage.jurisdictionDefault'),
                            },
                            { value: 'eu', label: t('operatorSettings.storage.jurisdictionEu') },
                          ]}
                          {...control}
                        />
                      )}
                    </Field>
                  </>
                ) : (
                  <Field
                    className="sm:col-span-2"
                    label={t('operatorSettings.storage.region')}
                    hideOptional
                    error={errors.region}
                  >
                    {(control) => (
                      <Select
                        name="region"
                        value={form.region}
                        disabled={testing}
                        onValueChange={(region) => set({ region })}
                        options={regions.map(([value, name]) => ({
                          value,
                          label: name ? `${name} (${value})` : value,
                        }))}
                        {...control}
                      />
                    )}
                  </Field>
                )}
                <Field
                  label={t('operatorSettings.storage.accessKey')}
                  required
                  error={errors.access_key_id}
                >
                  {(control) => <Input {...field('access_key_id')} {...control} />}
                </Field>
                <Field
                  label={t('operatorSettings.storage.secretKey')}
                  hint={sameAccount ? secretHint(t, stored) : undefined}
                  required={!(sameAccount && stored?.set)}
                  hideOptional
                  error={errors.secret_key}
                >
                  {(control) => (
                    <Input
                      {...field('secret_key')}
                      type="password"
                      autoComplete="new-password"
                      {...control}
                    />
                  )}
                </Field>
              </fieldset>
              {otherBucket ? <Banner>{t('operatorSettings.storage.moves')}</Banner> : null}
              {otherBucket && otherProvider ? (
                <Banner tone="warning">
                  {t('operatorSettings.storage.privacy', { provider: COMPANIES[form.provider] })}
                </Banner>
              ) : null}
              <div>
                <Button
                  type="submit"
                  disabled={testing}
                  variant={draft && !dirty ? 'secondary' : 'primary'}
                >
                  {t('operatorSettings.storage.save')}
                </Button>
              </div>
            </form>
          </SettingsCard>

          {draft ? (
            <SettingsCard id="storage-test" title={t('operatorSettings.storage.testHeading')}>
              <TestSteps steps={draft.steps} phase={phase} />
              <p className="text-sm text-muted" role="status">
                {phase === 'preparing'
                  ? t('operatorSettings.storage.gettingReady')
                  : testing
                    ? t('operatorSettings.storage.testing')
                    : dirty
                      ? t('operatorSettings.storage.saveFirst')
                      : settings.test_valid_until
                        ? t('operatorSettings.storage.validUntil', {
                            when: formatDateTime(settings.test_valid_until),
                          })
                        : t('operatorSettings.storage.testFirst')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={!dirty && !settings.can_switch_on ? 'primary' : 'secondary'}
                  disabled={dirty}
                  loading={testing}
                  onClick={() => void test(false)}
                >
                  {t('operatorSettings.storage.test')}
                </Button>
                <Button
                  variant={!dirty && settings.can_switch_on ? 'primary' : 'secondary'}
                  disabled={dirty || !settings.can_switch_on || testing}
                  onClick={() =>
                    change(
                      t('operatorSettings.storage.switchOnTitle'),
                      t('operatorSettings.storage.switchOnText', {
                        bucket: draft.bucket,
                        provider: PROVIDERS[draft.provider],
                      }),
                      t('operatorSettings.storage.switchOn'),
                      t('operatorSettings.storage.switchedOn'),
                    )((code) => operatorSettingsApi.switchStorageOn(etag, code))
                  }
                >
                  {t('operatorSettings.storage.switchOn')}
                </Button>
              </div>
            </SettingsCard>
          ) : null}

          <CorsRule rule={settings.cors_rule} />
        </>
      )}

      <CodeDialog
        action={action}
        onClose={() => setAction(null)}
        onRefused={setErrors}
        onReload={reload}
        sessionEnded={sessionEnded}
      />
    </div>
  );
}

const TONES = {
  passed: { tone: 'success', icon: CircleCheck },
  failed: { tone: 'danger', icon: CircleX },
  running: { tone: 'info', icon: Hourglass },
  waiting: { tone: 'neutral', icon: undefined },
  not_needed: { tone: 'neutral', icon: undefined },
} as const;

/** The three steps of the test, each with its result in words. */
function TestSteps({ steps, phase }: { steps: Steps; phase: Phase | null }) {
  const { t } = useI18n();
  const textOf = (name: StepName): string | null => {
    const { status, code, message } = steps[name];
    const { checked, missing } = steps.files;
    if (status === 'not_needed') return t('operatorSettings.storage.sameBucket');
    if (name === 'files' && status === 'passed')
      return t('operatorSettings.storage.filesChecked', { count: checked });
    if (status !== 'failed') return null;
    if (code === 'files-missing')
      return t('operatorSettings.storage.filesMissing', { count: missing, checked });
    // a newer server may know a reason this page does not: its own words then
    return code && code in ERROR_OF
      ? t(`operatorSettings.storage.errors.${ERROR_OF[code]}`)
      : message;
  };
  return (
    <ol className="flex flex-col gap-3">
      {(['server', 'browser', 'files'] as const).map((name) => {
        const running = name === 'browser' ? phase === 'browser' : phase === 'server';
        const status = running ? 'running' : steps[name].status;
        const text = running ? null : textOf(name);
        const { tone, icon } = TONES[status];
        return (
          <li key={name} data-testid={`storage-step-${name}`} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-medium">
                {t(`operatorSettings.storage.step.${name}`)}
              </span>
              <Badge tone={tone} icon={icon}>
                {t(`operatorSettings.storage.status.${status}`)}
              </Badge>
            </div>
            {text ? (
              <p
                className={
                  status === 'failed' ? 'text-base text-danger-text' : 'text-base text-muted'
                }
              >
                {text}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function CorsRule({ rule }: { rule: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <SettingsCard
      id="storage-cors"
      title={t('operatorSettings.storage.cors')}
      description={t('operatorSettings.storage.corsText')}
    >
      <pre
        dir="ltr"
        tabIndex={0}
        aria-labelledby="storage-cors"
        className="overflow-x-auto rounded-md bg-sunken p-3 font-tag text-sm"
      >
        {rule}
      </pre>
      <div>
        <Button size="sm" onClick={() => void copyText(rule).then(setCopied)}>
          {copied ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          {t(copied ? 'operatorSettings.copied' : 'operatorSettings.copy')}
        </Button>
      </div>
    </SettingsCard>
  );
}
