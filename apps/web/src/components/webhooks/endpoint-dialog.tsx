'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ChoiceArea, readStoredFlag, writeStoredFlag } from '@/components/ui/choice-area';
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
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  EVENT_GROUPS,
  type EventGroup,
  WEBHOOK_EVENTS,
  eventGroup,
  webhookKeys,
  webhooksApi,
  type SubscribableEvent,
  type WebhookEndpoint,
  type WebhookEndpointWithSecret,
} from '@/lib/webhooks/api';
import { SecretOnce, eventText } from './webhook-parts';

/** The "Show event codes" choice is remembered in this browser under this key. */
const SHOW_CODES_KEY = 'at.webhooks.showCodes';

interface FieldErrors {
  url?: string;
  events?: string;
  description?: string;
}

/** The event types to offer: the API's catalogue (without `ping`), or the contract's list until it answers. */
function useEventTypes(enabled: boolean): SubscribableEvent[] {
  const types = useQuery({
    queryKey: webhookKeys.eventTypes(),
    queryFn: () => webhooksApi.eventTypes(),
    enabled,
    staleTime: 60 * 60_000,
    retry: false,
  });
  const listed = types.data
    ?.map((type) => type.type)
    .filter((type): type is SubscribableEvent => type !== 'ping');
  return listed && listed.length > 0 ? listed : [...WEBHOOK_EVENTS];
}

function looksLikeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Add or edit an endpoint (M5-HOOK-01): the address, a description and the event types, grouped. The
 * API's 422 messages appear under the field they point at (`/url`, `/events`). After an add the dialog
 * shows the new signing secret ONCE, with Copy, and the endpoint opens only when it is closed.
 */
export function EndpointDialog({
  open,
  onOpenChange,
  endpoint,
  etag,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Editing this endpoint; adding a new one without it. */
  endpoint?: WebhookEndpoint;
  etag?: string;
  /** Called once the administrator closes the dialog after a create. */
  onCreated?: (endpoint: WebhookEndpoint) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const editing = !!endpoint;
  const available = useEventTypes(open);

  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [events, setEvents] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<EventGroup>>(new Set());
  const [showCodes, setShowCodes] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<WebhookEndpointWithSecret | null>(null);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset the form when (re)opened */
    setUrl(endpoint?.url ?? '');
    setDescription(endpoint?.description ?? '');
    setEvents(new Set(endpoint?.events ?? []));
    // the groups that already have a chosen event start open: Edit shows the current events at a glance
    setExpanded(
      new Set(
        (endpoint?.events ?? [])
          .map(eventGroup)
          .filter((group): group is EventGroup => group !== null),
      ),
    );
    setShowCodes(readStoredFlag(SHOW_CODES_KEY));
    setErrors({});
    setFormError(null);
    setBusy(false);
    setCreated(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, endpoint]);

  const close = () => {
    onOpenChange(false);
    if (created) {
      const { secret: _secret, ...plain } = created;
      onCreated?.(plain);
    }
  };

  const toggle = (types: readonly string[], on: boolean) => {
    setEvents((old) => {
      const next = new Set(old);
      for (const type of types) {
        if (on) next.add(type);
        else next.delete(type);
      }
      return next;
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: FieldErrors = {};
    const trimmed = url.trim();
    if (!trimmed) next.url = t('webhooks.form.urlRequired');
    else if (!looksLikeUrl(trimmed)) next.url = t('webhooks.form.urlInvalid');
    if (events.size === 0) next.events = t('webhooks.form.eventsRequired');
    setErrors(next);
    setFormError(null);
    if (next.url || next.events) return;

    const chosen = available.filter((type) => events.has(type));
    // keep a type the endpoint has that this catalogue does not list (sent back unchanged)
    const kept = [...events].filter(
      (type) => !chosen.includes(type as SubscribableEvent),
    ) as SubscribableEvent[];
    const body = {
      url: trimmed,
      description: description.trim() || null,
      events: [...chosen, ...kept],
    };
    setBusy(true);
    try {
      if (editing) {
        await webhooksApi.update(endpoint.id, body, etag);
        toast({ variant: 'success', title: t('webhooks.form.saved') });
        onOpenChange(false);
      } else {
        // the answer holds the secret: kept in this dialog's state only, never in the query cache
        setCreated(await webhooksApi.create(body));
      }
      void client.invalidateQueries({ queryKey: webhookKeys.all });
    } catch (err) {
      const ui = getApi().toUiError(err);
      const fields: FieldErrors = {};
      const rest: string[] = [];
      for (const fe of ui.fieldErrors) {
        const pointer = fe.pointer.replace(/^\/body/, '');
        if (pointer === '/url') fields.url ??= fe.message;
        else if (pointer.startsWith('/events')) fields.events ??= fe.message;
        else if (pointer === '/description') fields.description ??= fe.message;
        else rest.push(fe.message);
      }
      setErrors(fields);
      const placed = Object.keys(fields).length > 0 && rest.length === 0;
      setFormError(placed ? null : ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent size="lg" data-testid="webhook-endpoint-dialog">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('webhooks.secret.createdTitle')}</DialogTitle>
              <DialogDescription className="wrap-anywhere">{created.url}</DialogDescription>
            </DialogHeader>
            <SecretOnce endpoint={created} />
            <DialogFooter>
              <Button variant="primary" onClick={close}>
                {t('webhooks.secret.done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                {editing ? t('webhooks.form.editTitle') : t('webhooks.form.addTitle')}
              </DialogTitle>
              <DialogDescription>{t('webhooks.form.intro')}</DialogDescription>
            </DialogHeader>
            <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
              <Field
                label={t('webhooks.form.url')}
                required
                hint={t('webhooks.form.urlHint')}
                error={errors.url}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://"
                    value={url}
                    invalid={!!errors.url}
                    onChange={(e) => setUrl(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('webhooks.form.description')}
                hint={t('webhooks.form.descriptionHint')}
                error={errors.description}
              >
                {(control) => (
                  <Input
                    {...control}
                    maxLength={500}
                    value={description}
                    invalid={!!errors.description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                )}
              </Field>
              <fieldset
                className="flex flex-col gap-3"
                aria-describedby={errors.events ? 'webhook-events-error' : 'webhook-events-hint'}
              >
                <legend className="text-base font-medium text-text">
                  {t('webhooks.form.events')}
                  <span className="ml-1 font-normal text-muted">{t('common.required')}</span>
                </legend>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p id="webhook-events-hint" className="text-sm text-muted">
                    {t('webhooks.form.eventsHint')}
                  </p>
                  <Checkbox
                    checked={showCodes}
                    onCheckedChange={(v) => {
                      setShowCodes(v === true);
                      writeStoredFlag(SHOW_CODES_KEY, v === true);
                    }}
                    label={
                      <span className="text-sm text-muted">{t('webhooks.form.showCodes')}</span>
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => setEvents(new Set(available))}>
                    {t('webhooks.form.selectAll')}
                  </Button>
                  <Button size="sm" variant="link" onClick={() => setEvents(new Set())}>
                    {t('webhooks.form.clearAll')}
                  </Button>
                  <span className="text-sm text-muted" aria-live="polite">
                    {t('webhooks.form.selected', { count: events.size })}
                  </span>
                </div>
                <ul className="min-w-0 divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {EVENT_GROUPS.map((group) => {
                    const types = available.filter((type) => eventGroup(type) === group);
                    if (types.length === 0) return null;
                    const groupName = t(`webhooks.groups.${group}`);
                    return (
                      <ChoiceArea
                        key={group}
                        data-testid={`webhook-group-${group}`}
                        name={groupName}
                        options={types.map((type) => ({
                          value: type,
                          label: eventText(t, type),
                          code: type,
                        }))}
                        chosen={events}
                        expanded={expanded.has(group)}
                        showCodes={showCodes}
                        selectAllLabel={t('webhooks.form.selectGroup', { group: groupName })}
                        noneLabel={t('webhooks.form.groupNone')}
                        countLabel={(n, total) =>
                          t('webhooks.form.groupCount', { chosen: n, total })
                        }
                        onExpandedChange={(on) =>
                          setExpanded((old) => {
                            const next = new Set(old);
                            if (on) next.add(group);
                            else next.delete(group);
                            return next;
                          })
                        }
                        onToggle={toggle}
                      />
                    );
                  })}
                </ul>
                {errors.events ? (
                  <p id="webhook-events-error" role="alert" className="text-sm text-danger-text">
                    {errors.events}
                  </p>
                ) : null}
              </fieldset>
              {editing ? (
                <p className="text-sm text-muted">{t('webhooks.form.secretKept')}</p>
              ) : null}
              {formError ? (
                <FormError
                  message={
                    formError.status === 409 && !editing
                      ? t('webhooks.form.tooMany')
                      : `${t('webhooks.form.failed')} ${uiErrorText(t, formError)}`
                  }
                  requestId={formError.requestId}
                />
              ) : null}
              <DialogFooter>
                <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
                <Button type="submit" variant="primary" loading={busy}>
                  {editing ? t('webhooks.form.save') : t('webhooks.form.create')}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
