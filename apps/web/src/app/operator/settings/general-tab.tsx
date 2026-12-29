'use client';

import { CIN_PATTERN, GST_STATES, gstinValid } from '@assettracker/schemas';
import { Check, Copy } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { copyText } from '@/lib/clipboard';
import {
  operatorSettingsApi,
  type GeneralSettings,
  type GeneralSettingsUpdate,
  type StoredSecret,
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

const TENANT = /^(common|organizations|consumers|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const STATES = Object.entries(GST_STATES).map(([value, name]) => ({
  value,
  label: `${name} (${value})`,
}));

type Provider = 'google' | 'microsoft';

interface Form {
  support_email: string;
  signup: GeneralSettings['signup'];
  ownCompany: boolean;
  legal_name: string;
  address: string;
  gstin: string;
  cin: string;
  state_code: string;
  google_id: string;
  google_secret: string;
  microsoft_id: string;
  microsoft_secret: string;
  microsoft_tenant: string;
}

function formOf(s: GeneralSettings): Form {
  const company = s.company ?? s.server.company;
  return {
    support_email: s.support_email ?? '',
    signup: s.signup,
    ownCompany: s.company !== null,
    legal_name: company.legal_name,
    address: company.address,
    gstin: company.gstin ?? '',
    cin: company.cin ?? '',
    state_code: company.state_code ?? '',
    google_id: s.google?.client_id ?? '',
    google_secret: '',
    microsoft_id: s.microsoft?.client_id ?? '',
    microsoft_secret: '',
    microsoft_tenant: s.microsoft?.tenant ?? 'common',
  };
}

export function GeneralTab() {
  const { tab, setTab, failed, reload, sessionEnded } = useSettingsTab(operatorSettingsApi.general);
  if (!tab) return <TabPlaceholder failed={failed} reload={reload} />;
  return (
    <GeneralForm
      key={tab.etag}
      tab={tab}
      onChanged={setTab}
      reload={reload}
      sessionEnded={sessionEnded}
    />
  );
}

function GeneralForm({
  tab,
  onChanged,
  reload,
  sessionEnded,
}: {
  tab: Tab<GeneralSettings>;
  onChanged: (tab: Tab<GeneralSettings>) => void;
  reload: () => void;
  sessionEnded: SessionEnded;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { settings, etag } = tab;
  const { server } = settings;
  const [form, setForm] = useState(() => formOf(settings));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [action, setAction] = useState<CodeAction | null>(null);
  const companyId = useId();
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const text = (name: Exclude<keyof Form, 'ownCompany' | 'signup'>) => ({
    name,
    value: form[name],
    autoComplete: 'off',
    onChange: (e: { target: { value: string } }) => set({ [name]: e.target.value }),
  });

  /** The stored secret belongs to the client ID it was entered with: with another one it is asked again. */
  const storedSecret = (p: Provider): StoredSecret | undefined =>
    settings[p]?.client_id === form[`${p}_id`].trim() ? settings[p].client_secret : undefined;

  /** What to send, or null with the fields marked. */
  const checked = (): Omit<GeneralSettingsUpdate, 'code'> | null => {
    const found: FieldErrors = {};
    const required = t('operatorSettings.required');
    const support = form.support_email.trim();
    if (support && !EMAIL.test(support)) found.support_email = t('operatorSettings.emailInvalid');
    const gstin = form.gstin.trim().toUpperCase();
    const cin = form.cin.trim().toUpperCase();
    if (form.ownCompany) {
      if (!form.legal_name.trim()) found['company.legal_name'] = required;
      if (!form.address.trim()) found['company.address'] = required;
      if (!form.state_code) found['company.state_code'] = required;
      if (gstin && !gstinValid(gstin))
        found['company.gstin'] = t('operatorSettings.general.gstinInvalid');
      else if (gstin && form.state_code && gstin.slice(0, 2) !== form.state_code)
        found['company.gstin'] = t('operatorSettings.general.gstinState');
      if (cin && !CIN_PATTERN.test(cin))
        found['company.cin'] = t('operatorSettings.general.cinInvalid');
    }
    const keys = (p: Provider) => {
      const client_id = form[`${p}_id`].trim();
      const client_secret = form[`${p}_secret`].trim();
      if (!client_id) {
        if (client_secret) found[`${p}.client_id`] = required;
        return null;
      }
      if (!client_secret && !storedSecret(p)?.set)
        found[`${p}.client_secret`] = t('operatorSettings.general.clientSecretAgain');
      return { client_id, ...(client_secret ? { client_secret } : {}) };
    };
    const google = keys('google');
    const microsoft = keys('microsoft');
    const tenant = form.microsoft_tenant.trim().toLowerCase();
    if (microsoft && !TENANT.test(tenant))
      found['microsoft.tenant'] = t('operatorSettings.general.tenantInvalid');
    setErrors(found);
    if (Object.keys(found).length > 0) return null;
    return {
      support_email: support || null,
      signup: form.signup,
      company: form.ownCompany
        ? {
            legal_name: form.legal_name.trim(),
            address: form.address.trim(),
            gstin: gstin || null,
            cin: cin || null,
            state_code: form.state_code,
          }
        : null,
      google,
      microsoft: microsoft ? { ...microsoft, tenant } : null,
    };
  };

  const isOpen = (signup: Form['signup']) =>
    signup === 'server' ? server.signup : signup === 'on';
  const opens = isOpen(form.signup) && !isOpen(settings.signup);
  const closes = !isOpen(form.signup) && isOpen(settings.signup);
  const effect = opens
    ? t('operatorSettings.general.signupOnText')
    : closes
      ? t('operatorSettings.general.signupOffText')
      : null;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = checked();
    if (!body) return;
    setAction({
      title: t('operatorSettings.general.saveTitle'),
      text: [t('operatorSettings.general.saveText'), effect].filter(Boolean).join(' '),
      label: t('operatorSettings.general.save'),
      run: async (code) => {
        const next = await operatorSettingsApi.saveGeneral(etag, { ...body, code });
        toast({ variant: 'success', title: t('operatorSettings.general.saved') });
        onChanged(next);
      },
    });
  };

  const onOff = (on: boolean) =>
    t(on ? 'operatorSettings.general.on' : 'operatorSettings.general.off');

  return (
    <>
      <form
        className="flex flex-col gap-4"
        noValidate
        aria-label={t('operatorSettings.tabs.general')}
        onSubmit={save}
      >
        <SettingsCard id="general-support" title={t('operatorSettings.general.support')}>
          <Field
            label={t('operatorSettings.general.supportEmail')}
            hint={t('operatorSettings.general.supportEmailHint', { email: server.support_email })}
            error={errors.support_email}
          >
            {(control) => (
              <Input {...text('support_email')} inputMode="email" dir="ltr" {...control} />
            )}
          </Field>
        </SettingsCard>

        <SettingsCard id="general-signup" title={t('operatorSettings.general.signup')}>
          <Field label={t('operatorSettings.general.signupLabel')} hideOptional>
            {(control) => (
              <Select
                name="signup"
                value={form.signup}
                onValueChange={(value) => set({ signup: value as Form['signup'] })}
                options={[
                  {
                    value: 'server',
                    label: t('operatorSettings.general.signupServer', {
                      state: onOff(server.signup),
                    }),
                  },
                  { value: 'on', label: onOff(true) },
                  { value: 'off', label: onOff(false) },
                ]}
                {...control}
              />
            )}
          </Field>
          {effect ? <Banner tone={opens ? 'warning' : 'info'}>{effect}</Banner> : null}
        </SettingsCard>

        <SettingsCard
          id="general-company"
          title={t('operatorSettings.general.company')}
          description={t('operatorSettings.general.companyText')}
        >
          <div className="flex items-center gap-2">
            <Checkbox
              id={companyId}
              checked={form.ownCompany}
              onCheckedChange={(value) => set({ ownCompany: value === true })}
            />
            <label htmlFor={companyId} className="text-base font-medium">
              {t('operatorSettings.general.companyOwn')}
            </label>
          </div>
          {form.ownCompany ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                className="sm:col-span-2"
                label={t('operatorSettings.general.legalName')}
                required
                error={errors['company.legal_name']}
              >
                {(control) => <Input {...text('legal_name')} maxLength={200} {...control} />}
              </Field>
              <Field
                className="sm:col-span-2"
                label={t('operatorSettings.general.address')}
                required
                error={errors['company.address']}
              >
                {(control) => (
                  <Textarea {...text('address')} maxLength={400} rows={3} {...control} />
                )}
              </Field>
              <Field
                label={t('operatorSettings.general.state')}
                required
                error={errors['company.state_code']}
              >
                {(control) => (
                  <Select
                    name="state_code"
                    value={form.state_code || undefined}
                    placeholder={t('operatorSettings.general.statePlaceholder')}
                    onValueChange={(value) => set({ state_code: value })}
                    options={STATES}
                    invalid={Boolean(errors['company.state_code'])}
                    {...control}
                  />
                )}
              </Field>
              <Field label={t('operatorSettings.general.gstin')} error={errors['company.gstin']}>
                {(control) => (
                  <Input {...text('gstin')} maxLength={15} className="font-tag" {...control} />
                )}
              </Field>
              <Field
                label={t('operatorSettings.general.cin')}
                hint={t('operatorSettings.general.cinHint')}
                error={errors['company.cin']}
              >
                {(control) => (
                  <Input {...text('cin')} maxLength={21} className="font-tag" {...control} />
                )}
              </Field>
            </div>
          ) : (
            <p className="text-base wrap-anywhere text-muted">
              {t('operatorSettings.general.companyServer', { name: server.company.legal_name })}
            </p>
          )}
        </SettingsCard>

        <SettingsCard
          id="general-sign-in"
          title={t('operatorSettings.general.signIn')}
          description={t('operatorSettings.general.signInText')}
        >
          <ProviderKeys
            provider="google"
            onServer={server.google}
            redirect={settings.redirect_uris.google}
            stored={storedSecret('google')}
            errors={errors}
            id={text('google_id')}
            secret={text('google_secret')}
          />
          <ProviderKeys
            provider="microsoft"
            onServer={server.microsoft}
            redirect={settings.redirect_uris.microsoft}
            stored={storedSecret('microsoft')}
            errors={errors}
            id={text('microsoft_id')}
            secret={text('microsoft_secret')}
          >
            <Field
              className="sm:col-span-2"
              label={t('operatorSettings.general.tenant')}
              hint={t('operatorSettings.general.tenantHint')}
              hideOptional
              error={errors['microsoft.tenant']}
            >
              {(control) => (
                <Input {...text('microsoft_tenant')} dir="ltr" spellCheck={false} {...control} />
              )}
            </Field>
          </ProviderKeys>
        </SettingsCard>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary">
            {t('operatorSettings.general.save')}
          </Button>
          {Object.keys(errors).length > 0 ? (
            <p role="alert" className="text-sm text-danger-text">
              {t('operatorSettings.checkFields')}
            </p>
          ) : (
            <LastChange at={settings.updated_at} by={settings.updated_by} />
          )}
        </div>
      </form>
      <CodeDialog
        action={action}
        onClose={() => setAction(null)}
        onRefused={setErrors}
        onReload={reload}
        sessionEnded={sessionEnded}
      />
    </>
  );
}

interface TextProps {
  name: string;
  value: string;
  autoComplete: string;
  onChange: (e: { target: { value: string } }) => void;
}

/** The keys of one provider and the redirect address to register there. */
function ProviderKeys({
  provider,
  onServer,
  redirect,
  stored,
  errors,
  id,
  secret,
  children,
}: {
  provider: Provider;
  /** The server has keys of its own, used while the client ID is empty here. */
  onServer: boolean;
  redirect: string;
  stored?: StoredSecret;
  errors: FieldErrors;
  id: TextProps;
  secret: TextProps;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const headingId = useId();
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 border-t border-border pt-4"
    >
      <h3 id={headingId} className="text-base font-semibold">
        {t(`operatorSettings.general.${provider}`)}
      </h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label={t('operatorSettings.general.clientId')}
          hint={t(
            onServer
              ? 'operatorSettings.general.clientIdHintSet'
              : 'operatorSettings.general.clientIdHintNone',
          )}
          error={errors[`${provider}.client_id`]}
        >
          {(control) => <Input {...id} dir="ltr" spellCheck={false} {...control} />}
        </Field>
        <Field
          label={t('operatorSettings.general.clientSecret')}
          hint={secretHint(t, stored)}
          error={errors[`${provider}.client_secret`]}
        >
          {(control) => (
            <Input {...secret} type="password" autoComplete="new-password" {...control} />
          )}
        </Field>
        {children}
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <span id={labelId} className="text-sm font-medium">
            {t('operatorSettings.general.redirect')}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <code
              aria-labelledby={labelId}
              className="min-w-0 flex-1 basis-60 rounded-md border border-border bg-sunken px-3 py-2 font-tag text-sm break-all"
            >
              {redirect}
            </code>
            <Button size="sm" onClick={() => void copyText(redirect).then(setCopied)}>
              {copied ? (
                <Check aria-hidden className="size-4" />
              ) : (
                <Copy aria-hidden className="size-4" />
              )}
              {t(copied ? 'operatorSettings.copied' : 'operatorSettings.copy')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
