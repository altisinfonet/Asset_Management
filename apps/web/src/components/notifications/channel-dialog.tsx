'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useI18n, type TranslationKey } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  CHANNEL_ALERT_TYPES,
  IMMEDIATE_ALERT_TYPES,
  channelKeys,
  channelsApi,
  type ChannelAlertType,
  type ChannelApp,
  type NotificationChannel,
  type NotificationChannelTestResult,
} from '@/lib/notifications/channels-api';

const APPS: readonly ChannelApp[] = ['slack', 'teams'];
const GROUPS = [
  { id: 'atOnce', types: CHANNEL_ALERT_TYPES.filter((type) => IMMEDIATE_ALERT_TYPES.has(type)) },
  { id: 'summary', types: CHANNEL_ALERT_TYPES.filter((type) => !IMMEDIATE_ALERT_TYPES.has(type)) },
] as const;
const STEPS = [1, 2, 3, 4];

interface FieldErrors {
  name?: string;
  url?: string;
  types?: string;
}

/**
 * Add or edit a channel (V1.1-3, ED-108). The link is a secret: the field hides it, it is never filled
 * in from the saved channel, and leaving it empty on edit keeps the old one. The app of a saved channel
 * cannot change. "Send a test" posts to the pasted link, or to the saved one when the field is empty.
 */
export function ChannelDialog({
  open,
  onOpenChange,
  channel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Editing this channel; adding a new one without it. */
  channel?: NotificationChannel;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const editing = !!channel;
  // the version the change is made against: what the channel was when the dialog opened
  const version = useQuery({
    queryKey: ['notifications', 'channel-version', channel?.id],
    queryFn: async () => (await channelsApi.get(channel!.id)).etag ?? null,
    enabled: open && editing,
    gcTime: 0,
    retry: false,
  });

  const [name, setName] = useState('');
  const [app, setApp] = useState<ChannelApp>('slack');
  const [url, setUrl] = useState('');
  const [types, setTypes] = useState<ReadonlySet<ChannelAlertType>>(new Set());
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [result, setResult] = useState<NotificationChannelTestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset the form when (re)opened */
    setName(channel?.name ?? '');
    setApp(channel?.app ?? 'slack');
    setUrl('');
    setTypes(new Set(channel?.types ?? CHANNEL_ALERT_TYPES));
    setErrors({});
    setFormError(null);
    setResult(null);
    setBusy(false);
    setTesting(false);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, channel]);

  /** The API's field messages go under their field; anything else under the form. */
  const refused = (err: unknown) => {
    const ui = getApi().toUiError(err);
    // somebody else changed the channel: read the new version, so saving again works
    if (ui.kind === 'stale') void version.refetch();
    const fields: FieldErrors = {};
    const rest: string[] = [];
    for (const fe of ui.fieldErrors) {
      const pointer = fe.pointer.replace(/^\/body/, '');
      if (pointer === '/url') fields.url ??= fe.message;
      else if (pointer === '/name') fields.name ??= fe.message;
      else if (pointer.startsWith('/types')) fields.types ??= fe.message;
      else rest.push(fe.message);
    }
    setErrors(fields);
    setFormError(Object.keys(fields).length > 0 && rest.length === 0 ? null : ui);
  };

  const sendTest = async () => {
    const link = url.trim();
    setResult(null);
    setFormError(null);
    setErrors({});
    if (!link && !channel) {
      setErrors({ url: t('notifications.channels.form.linkRequired') });
      return;
    }
    setTesting(true);
    try {
      setResult(
        link ? await channelsApi.testLink({ app, url: link }) : await channelsApi.test(channel!.id),
      );
    } catch (err) {
      refused(err);
    } finally {
      setTesting(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const link = url.trim();
    const next: FieldErrors = {};
    if (!name.trim()) next.name = t('notifications.channels.form.nameRequired');
    if (!link && !editing) next.url = t('notifications.channels.form.linkRequired');
    if (types.size === 0) next.types = t('notifications.channels.form.alertsRequired');
    setErrors(next);
    setFormError(null);
    if (next.name || next.url || next.types) return;
    const chosen = CHANNEL_ALERT_TYPES.filter((type) => types.has(type));
    setBusy(true);
    try {
      if (channel) {
        await channelsApi.update(channel.id, version.data ?? undefined, {
          name: name.trim(),
          types: chosen,
          ...(link ? { url: link } : {}),
        });
      } else {
        await channelsApi.create({ name: name.trim(), app, url: link, types: chosen });
      }
      await client.invalidateQueries({ queryKey: channelKeys.list() });
      toast({
        variant: 'success',
        title: t(editing ? 'notifications.channels.saved' : 'notifications.channels.added'),
      });
      onOpenChange(false);
    } catch (err) {
      refused(err);
    } finally {
      setBusy(false);
    }
  };

  const steps = STEPS.map((n) => `notifications.channels.steps.${app}${n}` as TranslationKey);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="channel-dialog">
        <DialogHeader>
          <DialogTitle>
            {t(
              editing
                ? 'notifications.channels.form.editTitle'
                : 'notifications.channels.form.addTitle',
            )}
          </DialogTitle>
          <DialogDescription>{t('notifications.channels.form.intro')}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <Field label={t('notifications.channels.form.name')} required error={errors.name}>
            {(control) => (
              <Input
                {...control}
                maxLength={100}
                autoComplete="off"
                value={name}
                invalid={!!errors.name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <fieldset className="flex flex-col gap-2" disabled={editing}>
            <legend className="mb-2 text-base font-medium text-text">
              {t('notifications.channels.form.app')}
            </legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {APPS.map((value) => (
                <label key={value} className="inline-flex min-h-6 items-center gap-2 text-base">
                  <input
                    type="radio"
                    name="channel-app"
                    value={value}
                    checked={app === value}
                    onChange={() => {
                      setApp(value);
                      setResult(null);
                    }}
                    className="size-4 shrink-0 accent-primary"
                  />
                  {t(`notifications.channels.apps.${value}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            label={t('notifications.channels.form.link')}
            required={!editing}
            hideOptional
            hint={
              channel
                ? t('notifications.channels.form.linkKeep', { hint: channel.link_hint })
                : t('notifications.channels.form.linkHint')
            }
            error={errors.url}
          >
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                value={url}
                invalid={!!errors.url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setResult(null);
                }}
              />
            )}
          </Field>
          <details className="rounded-lg border border-border p-3 text-base">
            <summary className="cursor-pointer font-medium text-text">
              {t(`notifications.channels.steps.${app}Title`)}
            </summary>
            <ol className="mt-2 list-decimal ps-5 text-muted">
              {steps.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ol>
          </details>
          <div className="flex flex-col items-start gap-2">
            <Button loading={testing} onClick={() => void sendTest()}>
              <Send aria-hidden className="size-4 rtl:-scale-x-100" />
              {t('notifications.channels.test.send')}
            </Button>
            <div role="status" aria-live="polite">
              {result ? (
                <p
                  className={
                    result.ok
                      ? 'flex items-start gap-1.5 text-success-text'
                      : 'flex items-start gap-1.5 text-danger-text'
                  }
                >
                  {result.ok ? (
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
                  ) : (
                    <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span className="wrap-anywhere">
                    {result.ok ? t('notifications.channels.test.arrived') : result.message}
                  </span>
                </p>
              ) : null}
            </div>
          </div>
          <fieldset
            className="flex flex-col gap-3"
            aria-describedby={errors.types ? 'channel-types-error' : undefined}
          >
            <legend className="mb-2 text-base font-medium text-text">
              {t('notifications.channels.form.alerts')}
            </legend>
            {GROUPS.map((group) => (
              <div
                key={group.id}
                role="group"
                aria-labelledby={`channel-group-${group.id}`}
                className="flex flex-col gap-1.5"
              >
                <p id={`channel-group-${group.id}`} className="text-sm font-semibold text-muted">
                  {t(`notifications.channels.form.${group.id}`)}
                </p>
                {group.types.map((type) => (
                  <Checkbox
                    key={type}
                    checked={types.has(type)}
                    onCheckedChange={(on) =>
                      setTypes((old) => {
                        const next = new Set(old);
                        if (on === true) next.add(type);
                        else next.delete(type);
                        return next;
                      })
                    }
                    label={t(
                      `notifications.channels.types.${type.replace(/\./g, '_')}` as TranslationKey,
                    )}
                  />
                ))}
              </div>
            ))}
            {errors.types ? (
              <p id="channel-types-error" role="alert" className="text-sm text-danger-text">
                {errors.types}
              </p>
            ) : null}
          </fieldset>
          {formError ? (
            <FormError message={uiErrorText(t, formError)} requestId={formError.requestId} />
          ) : null}
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={busy}>
              {t(
                editing ? 'notifications.channels.form.save' : 'notifications.channels.form.create',
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
