'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { apiKeyKeys, apiKeysApi, type ApiKeyCreated } from '@/lib/api-keys/api';
import { PERMISSION_AREAS, presetPermissions, type PresetId } from '@/lib/api-keys/permissions';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { KeySecretOnce, usePermissionLabel } from './api-key-parts';

/** The expiry choices, in days (`null` = never). 90 days is the default. */
const EXPIRY_CHOICES: ReadonlyArray<number | null> = [30, 90, 365, null];
const DEFAULT_EXPIRY = 90;
const DAY_MS = 24 * 60 * 60_000;

interface FieldErrors {
  name?: string;
  scopes?: string;
  expires?: string;
}

/**
 * Create an API key (M5-API-01, ED-75): a name, when it expires, and the permissions, grouped by area,
 * with two quick choices. Only the permissions the signed-in person holds are offered (a key never
 * exceeds its owner; the API checks it again). After the create the dialog shows the key ONCE, with
 * Copy and an example; closing it returns to the list.
 */
export function CreateKeyDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { can } = useAuth();
  const client = useQueryClient();
  const label = usePermissionLabel();

  const areas = useMemo(
    () =>
      PERMISSION_AREAS.map((a) => ({
        ...a,
        permissions: a.permissions.filter((p) => can(p)),
      })).filter((a) => a.permissions.length > 0),
    [can],
  );
  const held = useMemo(() => areas.flatMap((a) => a.permissions), [areas]);

  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<number | null>(DEFAULT_EXPIRY);
  const [scopes, setScopes] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset the form when (re)opened */
    setName('');
    setExpiry(DEFAULT_EXPIRY);
    setScopes(new Set());
    setErrors({});
    setFormError(null);
    setBusy(false);
    setCreated(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open]);

  const toggle = (permissions: readonly string[], on: boolean) => {
    setScopes((old) => {
      const next = new Set(old);
      for (const p of permissions) {
        if (on) next.add(p);
        else next.delete(p);
      }
      return next;
    });
  };

  const preset = (id: PresetId) => setScopes(new Set(presetPermissions(id, held)));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: FieldErrors = {};
    if (!name.trim()) next.name = t('apiKeys.form.nameRequired');
    if (scopes.size === 0) next.scopes = t('apiKeys.form.permissionsRequired');
    setErrors(next);
    setFormError(null);
    if (next.name || next.scopes) return;
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        scopes: held.filter((p) => scopes.has(p)),
        expires_at: expiry === null ? null : new Date(Date.now() + expiry * DAY_MS).toISOString(),
      };
      // the answer holds the secret: kept in this dialog's state only, never in the query cache
      setCreated(await apiKeysApi.create(body));
      void client.invalidateQueries({ queryKey: apiKeyKeys.all });
    } catch (err) {
      const ui = getApi().toUiError(err);
      const fields: FieldErrors = {};
      const rest: string[] = [];
      for (const fe of ui.fieldErrors) {
        const pointer = fe.pointer.replace(/^\/body/, '');
        if (pointer === '/name') fields.name ??= fe.message;
        else if (pointer.startsWith('/scopes')) fields.scopes ??= fe.message;
        else if (pointer === '/expires_at') fields.expires ??= fe.message;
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="api-key-dialog">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('apiKeys.secret.title')}</DialogTitle>
              <DialogDescription className="wrap-anywhere">{created.name}</DialogDescription>
            </DialogHeader>
            <KeySecretOnce created={created} />
            <DialogFooter>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                {t('apiKeys.secret.done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('apiKeys.form.title')}</DialogTitle>
              <DialogDescription>{t('apiKeys.form.intro')}</DialogDescription>
            </DialogHeader>
            <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
              <Field
                label={t('apiKeys.form.name')}
                required
                hint={t('apiKeys.form.nameHint')}
                error={errors.name}
              >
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
              <fieldset className="flex flex-col gap-2" aria-describedby="api-key-expiry-hint">
                <legend className="text-base font-medium text-text">
                  {t('apiKeys.form.expiry')}
                </legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {EXPIRY_CHOICES.map((days) => (
                    <label
                      key={days ?? 'never'}
                      className="flex min-h-(--size-control) cursor-pointer items-center gap-2 text-base"
                    >
                      <input
                        type="radio"
                        name="api-key-expiry"
                        className="size-4 accent-(--color-primary)"
                        checked={expiry === days}
                        onChange={() => setExpiry(days)}
                      />
                      {days === null
                        ? t('apiKeys.form.expiryNever')
                        : t('apiKeys.form.expiryDays', { count: days })}
                    </label>
                  ))}
                </div>
                <p id="api-key-expiry-hint" className="text-sm text-muted">
                  {errors.expires ?? t('apiKeys.form.expiryHint')}
                </p>
              </fieldset>
              <fieldset
                className="flex min-w-0 flex-col gap-3"
                aria-describedby={errors.scopes ? 'api-key-scopes-error' : 'api-key-scopes-hint'}
              >
                <legend className="text-base font-medium text-text">
                  {t('apiKeys.form.permissions')}
                  <span className="ml-1 font-normal text-muted">{t('common.required')}</span>
                </legend>
                <p id="api-key-scopes-hint" className="text-sm text-muted">
                  {t('apiKeys.form.permissionsHint')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">{t('apiKeys.form.presets')}</span>
                  <Button size="sm" onClick={() => preset('readOnly')}>
                    {t('apiKeys.form.presetReadOnly')}
                  </Button>
                  <Button size="sm" onClick={() => preset('custodian')}>
                    {t('apiKeys.form.presetCustodian')}
                  </Button>
                  <Button size="sm" variant="link" onClick={() => setScopes(new Set())}>
                    {t('apiKeys.form.clear')}
                  </Button>
                  <span className="text-sm text-muted" aria-live="polite">
                    {t('apiKeys.form.selected', { count: scopes.size })}
                  </span>
                </div>
                <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                  {areas.map((area) => {
                    const chosen = area.permissions.filter((p) => scopes.has(p)).length;
                    const areaName = t(`apiKeys.areas.${area.area}`);
                    return (
                      <div
                        key={area.area}
                        className="flex min-w-0 flex-col gap-1.5"
                        data-testid={`api-key-area-${area.area}`}
                      >
                        <h3 className="text-sm font-semibold text-text">{areaName}</h3>
                        <Checkbox
                          checked={
                            chosen === 0
                              ? false
                              : chosen === area.permissions.length
                                ? true
                                : 'indeterminate'
                          }
                          onCheckedChange={(v) => toggle(area.permissions, v === true)}
                          label={
                            <span className="text-sm text-muted">
                              {t('apiKeys.form.selectArea', { area: areaName })}
                            </span>
                          }
                        />
                        <ul className="flex flex-col gap-1.5 pl-6">
                          {area.permissions.map((p) => (
                            <li key={p}>
                              <Checkbox
                                checked={scopes.has(p)}
                                onCheckedChange={(v) => toggle([p], v === true)}
                                labelClassName="items-start"
                                className="mt-1"
                                label={
                                  <span className="flex min-w-0 flex-col">
                                    <span>{label(p)}</span>
                                    <span className="font-tag text-xs break-all text-muted">
                                      {p}
                                    </span>
                                  </span>
                                }
                              />
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
                {errors.scopes ? (
                  <p id="api-key-scopes-error" role="alert" className="text-sm text-danger-text">
                    {errors.scopes}
                  </p>
                ) : null}
              </fieldset>
              {formError ? (
                <FormError
                  message={
                    formError.status === 409
                      ? t('apiKeys.form.tooMany')
                      : `${t('apiKeys.form.failed')} ${uiErrorText(t, formError)}`
                  }
                  requestId={formError.requestId}
                />
              ) : null}
              <DialogFooter>
                <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
                <Button type="submit" variant="primary" loading={busy}>
                  {t('apiKeys.form.submit')}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
