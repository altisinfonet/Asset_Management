'use client';

import { useEffect, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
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
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { peopleApi } from '@/lib/registry/api';
import type { Person } from '@/lib/registry/types';

export interface PersonEraseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  person: { value: Person; etag: string | undefined };
  onDone: () => Promise<void> | void;
}

/**
 * Erase a person without a login (0.8.5, lawyer brief F-8; Administrators only, `POST /v1/people/{id}/erase`). The
 * dialog says what goes (the name, contact details, notes and photo, and the organisation's data exports that
 * contain them) and what stays ("Erased person" with the asset history and the audit log), and asks to tick that it
 * cannot be undone. The erasure runs within minutes, the same as `person:erase` of the operators.
 */
export function PersonEraseDialog({ open, onOpenChange, person, onDone }: PersonEraseDialogProps) {
  const { t } = useI18n();
  const name = person.value.display_name;
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when (re)opened
      setBusy(false);
      setSure(false);
      setError(null);
    }
  }, [open]);

  const erase = async () => {
    setBusy(true);
    setError(null);
    try {
      await peopleApi.erase(person.value.id, person.etag);
      await onDone();
      onOpenChange(false);
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('personErase.title', { name })}</DialogTitle>
          <DialogDescription>{t('personErase.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-base text-text" data-testid="person-erase-details">
          <div>
            <p className="font-medium">{t('personErase.removedTitle')}</p>
            <ul className="list-disc ps-5">
              <li>{t('personErase.removed.details')}</li>
              <li>{t('personErase.removed.photo')}</li>
              <li>{t('personErase.removed.exports')}</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">{t('personErase.keptTitle')}</p>
            <ul className="list-disc ps-5">
              <li>{t('personErase.kept.record')}</li>
              <li>{t('personErase.kept.history')}</li>
            </ul>
          </div>
          <Banner tone="warning">{t('personErase.final')}</Banner>
          <Checkbox
            checked={sure}
            onCheckedChange={(v) => setSure(v === true)}
            label={t('personErase.confirm', { name })}
          />
        </div>
        {error ? <FormError message={uiErrorText(t, error)} requestId={error.requestId} /> : null}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} disabled={!sure} onClick={() => void erase()}>
            {t('personErase.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
