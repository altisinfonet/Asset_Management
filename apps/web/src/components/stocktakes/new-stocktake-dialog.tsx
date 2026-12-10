'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { LocationPicker } from '@/components/registry/location-picker';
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
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { useCategories } from '@/lib/registry/queries';
import { stocktakesApi, type Stocktake, type StocktakeCreate } from '@/lib/stocktakes/api';
import { savedViewsApi } from '@/lib/views/api';
import { useSupportSession } from '@/lib/support/api';

const NONE = '__none__';

interface Values {
  location: string;
  sublocations: boolean;
  view: string;
  category: string;
  name: string;
  note: string;
}
const EMPTY: Values = {
  location: '',
  sublocations: true,
  view: '',
  category: '',
  name: '',
  note: '',
};

/** The body of `POST /v1/stocktakes` from the form (empty choices left out). */
export function createBody(values: Values): StocktakeCreate {
  return {
    ...(values.location
      ? { location_id: values.location, include_sublocations: values.sublocations }
      : {}),
    ...(values.view ? { saved_view_id: values.view } : {}),
    ...(values.category ? { category_id: values.category } : {}),
    ...(values.name.trim() ? { name: values.name.trim() } : {}),
    ...(values.note.trim() ? { note: values.note.trim() } : {}),
  };
}

/**
 * "New stocktake" (WEB-18): what to count is a place (with what is inside it, by default), a saved
 * filter of the asset list, a category, or a mix of them (each narrows the others); a name and a
 * note are optional. A user limited to some locations must choose a place inside them (ED-26).
 */
export function NewStocktakeDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (stocktake: Stocktake) => void;
}) {
  const { t } = useI18n();
  const { locationScope } = useAuth();
  const scoped = locationScope !== null;
  const [values, setValues] = useState<Values>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [needOne, setNeedOne] = useState(false);
  const categories = useCategories();
  // saved views are personal: a support session has none (ED-82)
  const support = useSupportSession();
  const views = useQuery({
    queryKey: ['saved-views', 'assets'],
    queryFn: () => savedViewsApi.list(),
    enabled: open && !support,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a new dialog starts empty
      setValues(EMPTY);
      setError(null);
      setNeedOne(false);
    }
  }, [open]);

  const set = (patch: Partial<Values>) => {
    setValues((current) => ({ ...current, ...patch }));
    setNeedOne(false);
  };

  const fieldError = (pointer: string): string | undefined => {
    const found = error?.fieldErrors.find((e) => e.pointer === pointer);
    if (!found) return undefined;
    if (found.code === 'too-many') return t('stocktakes.create.tooMany');
    if (found.code === 'not-found') return t('stocktakes.create.notFound');
    if (found.code === 'required') {
      return scoped ? t('stocktakes.create.locationScoped') : t('stocktakes.create.needOne');
    }
    return found.message;
  };
  const locationError =
    fieldError('/location_id') ??
    (needOne
      ? scoped
        ? t('stocktakes.create.locationScoped')
        : t('stocktakes.create.needOne')
      : undefined);
  const viewError = fieldError('/saved_view_id');
  const categoryError = fieldError('/category_id');
  const generalError =
    error && !locationError && !viewError && !categoryError ? uiErrorText(t, error) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((scoped && !values.location) || (!values.location && !values.view && !values.category)) {
      setNeedOne(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await stocktakesApi.create(createBody(values));
      onCreated(created);
      onOpenChange(false);
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('stocktakes.create.title')}</DialogTitle>
          <DialogDescription>{t('stocktakes.create.description')}</DialogDescription>
        </DialogHeader>
        <form
          id="new-stocktake"
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <Field
            label={t('stocktakes.create.location')}
            hint={
              scoped ? t('stocktakes.create.locationScoped') : t('stocktakes.create.locationHint')
            }
            error={locationError}
            required={scoped}
          >
            {(control) => (
              <LocationPicker
                {...control}
                invalid={!!locationError}
                value={values.location}
                onChange={(location) => set({ location })}
                clearable
              />
            )}
          </Field>
          {values.location ? (
            <Checkbox
              label={t('stocktakes.create.sublocations')}
              checked={values.sublocations}
              onCheckedChange={(checked) => set({ sublocations: checked === true })}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('stocktakes.create.view')} error={viewError}>
              {(control) => (
                <Select
                  {...control}
                  invalid={!!viewError}
                  value={values.view || NONE}
                  onValueChange={(v) => set({ view: v === NONE ? '' : v })}
                  options={[
                    { value: NONE, label: t('stocktakes.create.noView') },
                    ...(views.data ?? []).map((v) => ({ value: v.id, label: v.name })),
                  ]}
                />
              )}
            </Field>
            <Field label={t('stocktakes.create.category')} error={categoryError}>
              {(control) => (
                <Select
                  {...control}
                  invalid={!!categoryError}
                  value={values.category || NONE}
                  onValueChange={(v) => set({ category: v === NONE ? '' : v })}
                  options={[
                    { value: NONE, label: t('stocktakes.create.anyCategory') },
                    ...(categories.data ?? [])
                      .filter((c) => !c.archived_at)
                      .map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
              )}
            </Field>
          </div>
          <Field label={t('stocktakes.create.name')}>
            {(control) => (
              <Input
                {...control}
                value={values.name}
                maxLength={200}
                placeholder={t('stocktakes.create.namePlaceholder')}
                onChange={(event) => set({ name: event.target.value })}
              />
            )}
          </Field>
          <Field label={t('stocktakes.create.note')}>
            {(control) => (
              <Textarea
                {...control}
                rows={2}
                value={values.note}
                onChange={(event) => set({ note: event.target.value })}
              />
            )}
          </Field>
          <FormError message={generalError} requestId={error?.requestId} />
        </form>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button type="submit" form="new-stocktake" variant="primary" loading={busy}>
            {t('stocktakes.create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
