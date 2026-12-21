'use client';

import { useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import {
  operatorSettingsApi,
  type EmailDraft,
  type EmailSettings,
  type Tab,
} from '@/lib/operator/settings';
import {
  CodeDialog,
  EMAIL,
  LastChange,
  secretHint,
  SettingsCard,
  TabPlaceholder,
  useSettingsTab,
  type CodeAction,
  type FieldErrors,
  type SessionEnded,
} from './settings-common';

type Security = EmailDraft['security'];
/** A name or an address (IPv6 has two colons at least), never `host:port` or a URL; the server checks it in full. */
const HOST = /^([a-z0-9.-]+|[0-9a-f]*:[0-9a-f:]*:[0-9a-f:.]*)$/;
const USUAL_PORT: Record<Security, string> = { tls: '465', starttls: '587' };

interface Form {
  host: string;
  port: string;
  security: Security;
  username: string;
  password: string;
  from_name: string;
  from_email: string;
}

/** The account being edited: the draft, else the one in use, else an empty one. */
function formOf(s: EmailSettings): Form {
  const account = s.draft ?? s.in_force;
  return {
    host: account?.host ?? '',
    port: String(account?.port ?? USUAL_PORT.starttls),
    security: account?.security ?? 'starttls',
    username: account?.username ?? '',
    password: '',
    from_name: account?.from_name ?? '',
    from_email: account?.from_email ?? '',
  };
}

export function EmailTab() {
  const { tab, setTab, failed, reload, sessionEnded } = useSettingsTab(operatorSettingsApi.email);
  if (!tab) return <TabPlaceholder failed={failed} reload={reload} />;
  // the version is the key: an answer (or a reload) starts the form from what is stored
  return (
    <Account
      key={tab.etag}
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
  tab: Tab<EmailSettings>;
  onChanged: (tab: Tab<EmailSettings>) => void;
  reload: () => void;
  sessionEnded: SessionEnded;
}) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { settings, etag } = tab;
  const { draft, in_force: inForce, server } = settings;
  const [initial] = useState(() => formOf(settings));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [action, setAction] = useState<CodeAction | null>(null);
  const [testing, setTesting] = useState(false);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = (Object.keys(form) as Array<keyof Form>).some((k) => form[k] !== initial[k]);

  const stored = (draft ?? inForce)?.password;
  // the server asks the password again when it would go to another host or user
  const sameAccount =
    form.host.trim().toLowerCase() === initial.host && form.username.trim() === initial.username;

  const change = (title: string, text: string, label: string, done: string) => {
    return (run: (code: string) => Promise<Tab<EmailSettings>>) =>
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
    const host = form.host.trim().toLowerCase();
    const username = form.username.trim();
    const port = Number(form.port);
    if (!host) found.host = t('operatorSettings.required');
    else if (!HOST.test(host)) found.host = t('operatorSettings.email.hostInvalid');
    if (!/^\d{1,5}$/.test(form.port) || port < 1 || port > 65535)
      found.port = t('operatorSettings.email.portInvalid');
    if (username && !form.password && !(sameAccount && stored?.set))
      found.password = t('operatorSettings.email.passwordAgain');
    if (!username && form.password) found.username = t('operatorSettings.required');
    if (!form.from_name.trim()) found.from_name = t('operatorSettings.required');
    if (!EMAIL.test(form.from_email.trim())) found.from_email = t('operatorSettings.emailInvalid');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    change(
      t('operatorSettings.email.saveTitle'),
      t('operatorSettings.email.saveText'),
      t('operatorSettings.email.save'),
      t('operatorSettings.email.saved'),
    )((code) =>
      operatorSettingsApi.saveEmailDraft(etag, {
        host,
        port,
        security: form.security,
        username: username || null,
        ...(form.password ? { password: form.password } : {}),
        from_name: form.from_name.trim(),
        from_email: form.from_email.trim(),
        code,
      }),
    );
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const next = await operatorSettingsApi.testEmail(etag);
      const result = next.settings.draft?.last_test;
      toast(
        result?.ok
          ? {
              variant: 'success',
              title: t('operatorSettings.email.testSent', { email: settings.test_recipient }),
            }
          : {
              variant: 'danger',
              title: t('operatorSettings.email.testNotSent'),
              description: result?.error ?? undefined,
            },
      );
      onChanged(next);
    } catch (err) {
      const ui = toOperatorError(err);
      if (sessionEnded(ui)) return;
      toast({
        variant: 'danger',
        title: t('operatorSettings.email.testNotSent'),
        description: ui.status === 412 ? t('operatorSettings.stale') : uiErrorText(t, ui),
        requestId: ui.requestId,
      });
      if (ui.status === 412) reload();
      setTesting(false);
    }
  };

  const from = (a: { from_name: string; from_email: string }) => `${a.from_name} <${a.from_email}>`;
  const test = draft?.last_test;
  const field = (name: keyof Form, attributes: { inputMode?: 'numeric' | 'email' } = {}) => ({
    name,
    value: form[name],
    onChange: (e: { target: { value: string } }) => set({ [name]: e.target.value }),
    autoComplete: 'off',
    ...attributes,
  });

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard id="email-in-use" title={t('operatorSettings.email.inUse')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-base font-medium">
              {inForce
                ? t('operatorSettings.email.fromConsole')
                : t('operatorSettings.email.fromServer')}
            </p>
            <p className="text-base wrap-anywhere text-muted">
              {inForce
                ? t('operatorSettings.email.sendsThrough', {
                    host: `${inForce.host}:${inForce.port}`,
                    from: from(inForce),
                  })
                : server.host
                  ? t('operatorSettings.email.sendsThrough', {
                      host: server.host,
                      from: server.from,
                    })
                  : t('operatorSettings.email.serverNone')}
            </p>
          </div>
          {inForce ? (
            <Button
              onClick={() =>
                change(
                  t('operatorSettings.email.useServerTitle'),
                  t('operatorSettings.email.useServerText'),
                  t('operatorSettings.email.useServer'),
                  t('operatorSettings.email.useServerDone'),
                )((code) => operatorSettingsApi.useServerEmail(etag, code))
              }
            >
              {t('operatorSettings.email.useServer')}
            </Button>
          ) : null}
        </div>
        <LastChange at={settings.updated_at} by={settings.updated_by} />
      </SettingsCard>

      <SettingsCard
        id="email-account"
        title={t('operatorSettings.email.heading')}
        description={
          inForce && !draft
            ? t('operatorSettings.email.editsCopy')
            : t('operatorSettings.email.steps')
        }
      >
        <form
          className="flex flex-col gap-4"
          noValidate
          aria-labelledby="email-account"
          onSubmit={save}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              className="sm:col-span-2"
              label={t('operatorSettings.email.host')}
              hint={t('operatorSettings.email.hostHint')}
              required
              error={errors.host}
            >
              {(control) => <Input {...field('host')} dir="ltr" spellCheck={false} {...control} />}
            </Field>
            <Field label={t('operatorSettings.email.security')} hideOptional>
              {(control) => (
                <Select
                  name="security"
                  value={form.security}
                  onValueChange={(value) => {
                    const security = value as Security;
                    // the usual port follows, unless another one was typed
                    const usual = Object.values(USUAL_PORT).includes(form.port);
                    set({ security, ...(usual ? { port: USUAL_PORT[security] } : {}) });
                  }}
                  options={(['starttls', 'tls'] as const).map((value) => ({
                    value,
                    label: t(`operatorSettings.email.${value}`),
                  }))}
                  {...control}
                />
              )}
            </Field>
            <Field label={t('operatorSettings.email.port')} required error={errors.port}>
              {(control) => (
                <Input {...field('port', { inputMode: 'numeric' })} className="w-28" {...control} />
              )}
            </Field>
            <Field
              label={t('operatorSettings.email.username')}
              hint={t('operatorSettings.email.usernameHint')}
              error={errors.username}
            >
              {(control) => (
                <Input {...field('username')} dir="ltr" spellCheck={false} {...control} />
              )}
            </Field>
            <Field
              label={t('operatorSettings.email.password')}
              hint={sameAccount ? secretHint(t, stored) : undefined}
              error={errors.password}
            >
              {(control) => (
                <Input
                  {...field('password')}
                  type="password"
                  autoComplete="new-password"
                  {...control}
                />
              )}
            </Field>
            <Field label={t('operatorSettings.email.fromName')} required error={errors.from_name}>
              {(control) => <Input {...field('from_name')} maxLength={100} {...control} />}
            </Field>
            <Field
              label={t('operatorSettings.email.fromEmail')}
              hint={t('operatorSettings.email.fromEmailHint')}
              required
              error={errors.from_email}
            >
              {(control) => (
                <Input {...field('from_email', { inputMode: 'email' })} dir="ltr" {...control} />
              )}
            </Field>
          </div>
          <div>
            <Button type="submit" variant={draft && !dirty ? 'secondary' : 'primary'}>
              {t('operatorSettings.email.save')}
            </Button>
          </div>
        </form>

        {draft ? (
          <div
            className="flex flex-col gap-3 border-t border-border pt-4"
            data-testid="email-draft"
          >
            <div>
              {test ? (
                <Badge tone={test.ok ? 'success' : 'danger'}>
                  {t(
                    test.ok
                      ? 'operatorSettings.email.testPassed'
                      : 'operatorSettings.email.testFailed',
                    { when: formatDateTime(test.at) },
                  )}
                </Badge>
              ) : (
                <Badge>{t('operatorSettings.email.notTested')}</Badge>
              )}
            </div>
            {test?.error ? <Banner tone="danger">{test.error}</Banner> : null}
            <p className="text-sm text-muted">
              {dirty
                ? t('operatorSettings.email.saveFirst')
                : `${t('operatorSettings.email.testTo', { email: settings.test_recipient })}${
                    settings.can_switch_on ? '' : ` ${t('operatorSettings.email.testFirst')}`
                  }`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={!dirty && !settings.can_switch_on ? 'primary' : 'secondary'}
                disabled={dirty}
                loading={testing}
                onClick={() => void sendTest()}
              >
                {t('operatorSettings.email.test')}
              </Button>
              <Button
                variant={!dirty && settings.can_switch_on ? 'primary' : 'secondary'}
                disabled={dirty || !settings.can_switch_on || testing}
                onClick={() =>
                  change(
                    t('operatorSettings.email.switchOnTitle'),
                    t('operatorSettings.email.switchOnText', {
                      host: draft.host,
                      from: from(draft),
                    }),
                    t('operatorSettings.email.switchOn'),
                    t('operatorSettings.email.switchedOn'),
                  )((code) => operatorSettingsApi.switchEmailOn(etag, code))
                }
              >
                {t('operatorSettings.email.switchOn')}
              </Button>
            </div>
          </div>
        ) : null}
      </SettingsCard>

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
