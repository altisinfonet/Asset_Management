'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  FormDialog,
  type CustomFieldContext,
  type FormFieldSpec,
} from '@/components/registry/form-dialog';
import { Button } from '@/components/ui/button';
import { Select, type SelectOption } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { manufacturersApi } from '@/lib/registry/api';
import { LOOKUP_KEYS } from '@/lib/registry/queries';
import type { Manufacturer } from '@/lib/registry/types';

/** What the field calls a manufacturer: a licence's publisher is a manufacturer too. */
export type ManufacturerWording = 'manufacturer' | 'publisher';

const NONE = '__none__';

/**
 * A manufacturer field with a "+ New manufacturer" (or "+ New publisher") button beside it, the
 * pattern of "New category" in the stock form (ED-43): the button opens a small dialog asking for
 * the name, creates the manufacturer, adds it to the cached list and selects it in the field. The
 * button shows only to people who may manage the catalogue (`catalog:manage`, as Settings >
 * Manufacturers).
 *
 * Call `renderField` from a `custom` field's `render` and put `dialog` next to the form's dialog, not
 * inside it: a synthetic submit event would bubble through the portal into the outer form.
 */
export function useNewManufacturer(wording: ManufacturerWording): {
  renderField: (ctx: CustomFieldContext, options: SelectOption[], emptyLabel: string) => ReactNode;
  dialog: ReactNode;
} {
  const t = useT();
  const { can } = useAuth();
  const allowed = can('catalog:manage');
  const [open, setOpen] = useState(false);
  // the field that pressed the button: its setter, and its select's id to give focus back to
  const target = useRef<{ set: (id: string) => void; id: string } | null>(null);
  const created = useRef(false);

  const renderField = useCallback(
    (
      { control, value, set, invalid }: CustomFieldContext,
      options: SelectOption[],
      emptyLabel: string,
    ) => (
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="min-w-0 flex-1">
          <Select
            {...control}
            invalid={invalid}
            value={String(value || '') || NONE}
            onValueChange={(v) => set(v === NONE ? '' : v)}
            options={[{ value: NONE, label: emptyLabel }, ...options]}
          />
        </div>
        {allowed ? (
          <Button
            type="button"
            className="shrink-0"
            onClick={() => {
              target.current = { set, id: control.id };
              created.current = false;
              setOpen(true);
            }}
          >
            <Plus aria-hidden className="size-4" />
            {t(`manufacturers.quick.${wording}.button`)}
          </Button>
        ) : null}
      </div>
    ),
    [allowed, t, wording],
  );

  const dialog = (
    <NewManufacturerDialog
      open={open}
      onOpenChange={setOpen}
      wording={wording}
      onCreated={(manufacturer) => {
        created.current = true;
        target.current?.set(manufacturer.id);
      }}
      onCloseAutoFocus={(event) => {
        // after creating, focus goes to the field that now shows the new one (not the button)
        if (!created.current || !target.current) return;
        const select = document.getElementById(target.current.id);
        if (!select) return;
        event.preventDefault();
        select.focus();
      }}
    />
  );

  return { renderField, dialog };
}

/** The small "New manufacturer" / "New publisher" dialog: a name, nothing else. */
function NewManufacturerDialog({
  open,
  onOpenChange,
  wording,
  onCreated,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wording: ManufacturerWording;
  onCreated: (manufacturer: Manufacturer) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useT();
  const { toast } = useToast();
  const client = useQueryClient();
  const fields: FormFieldSpec[] = [
    {
      name: 'name',
      label: t('manufacturers.quick.name'),
      kind: 'text',
      required: true,
      maxLength: 200,
      hint: t(`manufacturers.quick.${wording}.hint`),
    },
  ];
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`manufacturers.quick.${wording}.title`)}
      fields={fields}
      initial={{ name: '' }}
      submitLabel={t(`manufacturers.quick.${wording}.create`)}
      onCloseAutoFocus={onCloseAutoFocus}
      onSubmit={async (values) => {
        const name = typeof values.name === 'string' ? values.name.trim() : '';
        const manufacturer = await manufacturersApi.create({ name });
        client.setQueryData<Manufacturer[]>(LOOKUP_KEYS.manufacturers, (list) =>
          [...(list ?? []), manufacturer].sort((a, b) => a.name.localeCompare(b.name)),
        );
        void client.invalidateQueries({ queryKey: LOOKUP_KEYS.manufacturers });
        onCreated(manufacturer);
        toast({
          variant: 'success',
          title: t(`manufacturers.quick.${wording}.created`, { name: manufacturer.name }),
        });
      }}
    />
  );
}
