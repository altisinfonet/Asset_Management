'use client';

import { ApiError } from '@assettracker/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { AssetPicker, type AssetRef } from '@/components/registry/asset-picker';
import { PersonPicker, type PersonRef } from '@/components/registry/person-picker';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ActionDialog, type FieldErrors } from '@/components/w2/action-dialog';
import { useI18n } from '@/i18n';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { licensesApi, type License, type LicenseSeat } from '@/lib/licenses/api';
import { holderBody } from '@/lib/licenses/helpers';

type HolderType = 'person' | 'asset';

interface HolderState {
  type: HolderType;
  person: PersonRef | null;
  asset: AssetRef | null;
}
const EMPTY: HolderState = { type: 'person', person: null, asset: null };

const holderOf = (h: HolderState): { type: HolderType; id: string; name: string } | null => {
  if (h.type === 'person') {
    return h.person ? { type: 'person', id: h.person.id, name: h.person.display_name } : null;
  }
  return h.asset ? { type: 'asset', id: h.asset.id, name: h.asset.label } : null;
};

const useLicenseRefresh = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['licenses'] });
};

/**
 * A 409 `no-free-seat` reads "All 25 seats of X are in use ...": the problem's own detail is
 * replaced by the screen's sentence, so it says the same thing on every path.
 */
function rewordNoFreeSeat(err: unknown, message: string): unknown {
  if (err instanceof ApiError && err.code === 'no-free-seat') {
    return new ApiError(err.message, err.status, { ...(err.body as object), detail: message });
  }
  return err;
}

/** "Give it to": a person or a device, then the matching picker. */
function HolderFields({
  value,
  onChange,
  error,
}: {
  value: HolderState;
  onChange: (next: HolderState) => void;
  error?: string;
}) {
  const { t } = useI18n();
  const group = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-base font-medium text-text">{t('licenseSeats.to')}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {(['person', 'asset'] as const).map((type) => (
          <label
            key={type}
            className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-base"
          >
            <input
              type="radio"
              name={`${group}-holder`}
              value={type}
              checked={value.type === type}
              onChange={() => onChange({ ...value, type })}
              className="size-4 accent-(--color-primary)"
            />
            {type === 'person' ? t('licenseView.seats.person') : t('licenseView.seats.asset')}
          </label>
        ))}
      </div>
      {value.type === 'person' ? (
        <Field
          label={t('licenseView.seats.person')}
          required
          error={error}
          className="[&>label]:sr-only"
        >
          {(control) => (
            <PersonPicker
              {...control}
              value={value.person}
              onChange={(person) => onChange({ ...value, person })}
            />
          )}
        </Field>
      ) : (
        <Field
          label={t('licenseView.seats.asset')}
          required
          error={error}
          className="[&>label]:sr-only"
        >
          {(control) => (
            <AssetPicker
              {...control}
              value={value.asset}
              onChange={(asset) => onChange({ ...value, asset })}
            />
          )}
        </Field>
      )}
    </fieldset>
  );
}

function NoteField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      {(control) => (
        <Textarea
          {...control}
          rows={2}
          maxLength={2000}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/**
 * Assign one seat of a licence (or, with `seat`, give a held seat to someone else). Each attempt
 * carries an `Idempotency-Key`; a full licence is answered `409 no-free-seat` by the API, shown as
 * "All N seats are in use".
 */
export function AssignSeatDialog({
  open,
  onOpenChange,
  license,
  seat,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  license: License | null;
  /** Reassign this held seat instead of taking a new one. */
  seat?: LicenseSeat | null;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const refresh = useLicenseRefresh();
  const keys = useRef(createKeyKeeper());
  const [holder, setHolder] = useState<HolderState>(EMPTY);
  const [note, setNote] = useState('');
  const name = license?.name ?? '';
  const total = license?.seats ?? 0;
  const free = license?.seats_available ?? 0;
  const reassigning = !!seat;

  const validate = (): FieldErrors =>
    holderOf(holder) ? {} : { holder: t('licenseSeats.holderRequired') };

  return (
    <ActionDialog
      open={open && !!license}
      onOpenChange={onOpenChange}
      size="lg"
      title={
        reassigning
          ? t('licenseSeats.reassignTitle', { holder: seat?.holder_name ?? '' })
          : t('licenseSeats.assignTitle', { name })
      }
      description={
        reassigning
          ? t('licenseSeats.reassignDescription')
          : free > 0
            ? t('licenseSeats.assignDescription', { count: free, total })
            : t('licenseSeats.noneFree', { count: total })
      }
      submitLabel={reassigning ? t('licenseSeats.reassignSubmit') : t('licenseSeats.submit')}
      onOpen={() => {
        setHolder(EMPTY);
        setNote('');
        keys.current.renew();
      }}
      validate={validate}
      onSubmit={async () => {
        if (!license) return;
        const chosen = holderOf(holder)!;
        const body = { ...holderBody(chosen), ...(note.trim() ? { note: note.trim() } : {}) };
        try {
          if (seat) {
            await licensesApi.reassign(license.id, seat.id, body, keys.current.keyFor(body));
          } else {
            await licensesApi.assign(license.id, body, keys.current.keyFor(body));
          }
        } catch (err) {
          await refresh();
          throw rewordNoFreeSeat(err, t('licenseSeats.noFreeSeat', { count: total, name }));
        }
        keys.current.renew();
        await refresh();
        toast({
          variant: 'success',
          title: t('licenseSeats.assigned', { name, who: chosen.name }),
        });
      }}
    >
      {({ errors }) => (
        <>
          <HolderFields value={holder} onChange={setHolder} error={errors.holder} />
          <NoteField label={t('licenseSeats.note')} value={note} onChange={setNote} />
        </>
      )}
    </ActionDialog>
  );
}

/** Free a held seat (the row stays in the history), with an optional note. */
export function UnassignSeatDialog({
  open,
  onOpenChange,
  license,
  seat,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  license: License | null;
  seat: LicenseSeat | null;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const refresh = useLicenseRefresh();
  const [note, setNote] = useState('');
  return (
    <ActionDialog
      open={open && !!license && !!seat}
      onOpenChange={onOpenChange}
      title={t('licenseSeats.unassignTitle', { holder: seat?.holder_name ?? '' })}
      description={t('licenseSeats.unassignDescription')}
      submitLabel={t('licenseSeats.unassignSubmit')}
      submitVariant="danger"
      onOpen={() => setNote('')}
      onSubmit={async () => {
        if (!license || !seat) return;
        await licensesApi.unassign(license.id, seat.id, note.trim() || undefined);
        await refresh();
        toast({ variant: 'success', title: t('licenseSeats.unassigned') });
      }}
    >
      {() => <NoteField label={t('licenseSeats.unassignNote')} value={note} onChange={setNote} />}
    </ActionDialog>
  );
}
