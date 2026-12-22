'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import { operatorLanguagesApi, type OperatorLanguage } from '@/lib/operator/languages';
import { useOperatorSession } from '@/lib/operator/session';

/**
 * Operator console -> Languages (ED-87, plan decision 37): the seven languages of the product. Switching one on offers
 * it to every customer at once (the web and the phone carry the translations; no release); "beta" marks a machine
 * translation a native speaker has not reviewed yet. English is the source language: always on, never beta.
 */
export function LanguagesScreen() {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const [languages, setLanguages] = useState<OperatorLanguage[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [working, setWorking] = useState<string | null>(null);

  const sessionEnded = useCallback(
    (ui: UiError) => {
      if (ui.status !== 401) return false;
      ended();
      return true;
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorLanguagesApi
      .list(controller.signal)
      .then((list) => {
        setLanguages(list);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setLoadError(true);
      });
    return () => controller.abort();
  }, [sessionEnded]);

  const change = async (
    language: OperatorLanguage,
    body: { available?: boolean; beta?: boolean },
  ) => {
    setWorking(language.code);
    try {
      const updated = await operatorLanguagesApi.update(language.code, body);
      setLanguages((current) =>
        current ? current.map((l) => (l.code === updated.code ? updated : l)) : current,
      );
      toast({
        variant: 'success',
        title: t('operatorLanguages.saved', { name: language.english_name }),
      });
    } catch (err) {
      const ui = toOperatorError(err);
      if (sessionEnded(ui)) return;
      toast({
        variant: 'danger',
        title: t('operatorLanguages.saveFailed', { name: language.english_name }),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
    } finally {
      setWorking(null);
    }
  };

  const columns: DataTableColumn<OperatorLanguage>[] = [
    {
      id: 'language',
      header: t('operatorLanguages.columns.language'),
      cell: (l) => (
        <span className="flex flex-col">
          <span className="font-medium text-text" lang={l.code} dir={l.dir}>
            {l.name}
          </span>
          <span className="text-sm text-muted">
            {l.english_name} · {l.code}
          </span>
        </span>
      ),
    },
    {
      id: 'available',
      header: t('operatorLanguages.columns.available'),
      cell: (l) =>
        l.code === 'en' ? (
          <Badge tone="success">{t('operatorLanguages.source')}</Badge>
        ) : (
          <Checkbox
            aria-label={t('operatorLanguages.availableFor', { name: l.english_name })}

            checked={l.available}
            disabled={working === l.code}
            onCheckedChange={(value) => void change(l, { available: value === true })}
          />
        ),
    },
    {
      id: 'beta',
      header: t('operatorLanguages.columns.beta'),
      cell: (l) =>
        l.code === 'en' ? (
          <span className="text-sm text-muted">{'—'}</span>
        ) : (
          <Checkbox
            aria-label={t('operatorLanguages.betaFor', { name: l.english_name })}

            checked={l.beta}
            disabled={working === l.code}
            onCheckedChange={(value) => void change(l, { beta: value === true })}
          />
        ),
    },
    {
      id: 'changed',
      header: t('operatorLanguages.columns.changed'),
      cell: (l) => (
        <span className="text-sm text-muted">
          {l.updated_at
            ? t('operatorLanguages.changed', {
                when: formatDateTime(l.updated_at),
                who: l.updated_by ?? '',
              })
            : t('operatorLanguages.never')}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageTitle title={t('operatorLanguages.title')} />
      <PageHeader
        title={t('operatorLanguages.title')}
        description={t('operatorLanguages.description')}
      />
      {loadError ? (
        <Banner tone="danger">{t('operatorLanguages.loadFailed')}</Banner>
      ) : (
        <DataTable
          label={t('operatorLanguages.tableLabel')}
          columns={columns}
          rows={languages ?? []}
          getRowId={(l) => l.code}
          loading={languages === null}
        />
      )}
    </>
  );
}
