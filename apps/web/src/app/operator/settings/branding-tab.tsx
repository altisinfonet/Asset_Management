'use client';

import { ImageUp, Package } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { useShowBranding } from '@/lib/public-settings';
import {
  operatorSettingsApi,
  type BrandingSettings,
  type ImageKind,
  type ImageUpload,
  type Tab,
} from '@/lib/operator/settings';
import {
  CodeDialog,
  LastChange,
  SettingsCard,
  TabPlaceholder,
  useSettingsTab,
  type CodeAction,
} from './settings-common';

const TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];
/** The server's limit; it also checks and re-encodes the picture itself. */
const MAX_BYTES = 700 * 1024;

export function BrandingTab() {
  const { t } = useI18n();
  const { tab, setTab, failed, reload, sessionEnded } = useSettingsTab(
    operatorSettingsApi.branding,
  );
  const showBranding = useShowBranding();
  const [action, setAction] = useState<CodeAction | null>(null);
  const [refused, setRefused] = useState<string>();
  if (!tab) return <TabPlaceholder failed={failed} reload={reload} />;
  const card = (kind: ImageKind) => (
    <ImageCard
      // a saved image (or the default) starts the card anew
      key={`${kind}-${tab.settings[kind]?.url}`}
      kind={kind}
      tab={tab}
      ask={(next) => {
        setRefused(undefined);
        setAction(next);
      }}
      refused={refused}
      onChanged={(next) => {
        setTab(next);
        // this browser's tab shows the new icon at once
        showBranding(next.settings);
      }}
    />
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-base text-muted">
        {t('operatorSettings.branding.description')}
      </p>
      {card('logo')}
      {card('favicon')}
      <LastChange at={tab.settings.updated_at} by={tab.settings.updated_by} />
      <CodeDialog
        action={action}
        onClose={() => setAction(null)}
        onRefused={(errors) => setRefused(Object.values(errors)[0])}
        onReload={reload}
        sessionEnded={sessionEnded}
      />
    </div>
  );
}

interface Chosen {
  file: File;
  url: string;
}

function ImageCard({
  kind,
  tab,
  ask,
  refused,
  onChanged,
}: {
  kind: ImageKind;
  tab: Tab<BrandingSettings>;
  ask: (action: CodeAction) => void;
  /** Why the server refused the last image. */
  refused?: string;
  onChanged: (tab: Tab<BrandingSettings>) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [error, setError] = useState<string>();
  const current = tab.settings[kind];
  const name = t(`operatorSettings.branding.${kind}`);

  // the browser's own copy of the chosen file, for the preview
  useEffect(() => () => (chosen ? URL.revokeObjectURL(chosen.url) : undefined), [chosen]);

  const choose = (file: File | undefined) => {
    if (!file) return;
    setChosen(null);
    if (!TYPES.includes(file.type)) setError(t('operatorSettings.branding.wrongType'));
    else if (file.size > MAX_BYTES) setError(t('operatorSettings.branding.tooLarge'));
    else {
      setError(undefined);
      setChosen({ file, url: URL.createObjectURL(file) });
    }
  };

  const change = (title: string, text: string, label: string, done: string) => {
    return (run: (code: string) => Promise<Tab<BrandingSettings>>) =>
      ask({
        title,
        text,
        label,
        run: async (code) => {
          const next = await run(code);
          toast({ variant: 'success', title: done });
          setChosen(null);
          onChanged(next);
        },
      });
  };
  const save = ({ file }: Chosen) =>
    change(
      t('operatorSettings.branding.saveTitle'),
      t('operatorSettings.branding.saveText'),
      t('operatorSettings.branding.use'),
      t('operatorSettings.branding.saved'),
    )(async (code) =>
      operatorSettingsApi.setImage(tab.etag, kind, {
        content_type: file.type as ImageUpload['content_type'],
        data_base64: await base64Of(file),
        code,
      }),
    );

  const shown = chosen?.url ?? current?.url ?? null;
  const problem = error ?? (chosen ? refused : undefined);
  const hintId = `branding-${kind}-hint`;
  return (
    <SettingsCard
      id={`branding-${kind}`}
      title={name}
      description={<span id={hintId}>{t(`operatorSettings.branding.${kind}Hint`)}</span>}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(['light', 'dark'] as const).map((ground) => (
          <figure key={ground} className="flex flex-col gap-1">
            <div
              className={cn(
                'flex h-28 items-center justify-center rounded-md border border-border p-4',
                // fixed grounds, whatever the theme of this page: white as in emails, navy as in the side panel
                ground === 'light' ? 'bg-white text-[#0f172a]' : 'sidebar-scope',
              )}
            >
              {shown ? (
                // eslint-disable-next-line @next/next/no-img-element -- a static export has no image optimiser
                <img
                  src={shown}
                  alt={t('operatorSettings.branding.previewOf', { name })}
                  className={cn(
                    'object-contain',
                    kind === 'logo' ? 'max-h-16 max-w-full' : 'size-8',
                  )}
                  onError={() => {
                    if (!chosen) return;
                    setChosen(null);
                    setError(t('operatorSettings.branding.unreadable'));
                  }}
                />
              ) : (
                <Package aria-hidden className="size-8" />
              )}
            </div>
            <figcaption className="text-sm text-muted">
              {t(`operatorSettings.branding.${ground}`)}
            </figcaption>
          </figure>
        ))}
      </div>
      {chosen ? (
        <p role="status" className="text-sm wrap-anywhere text-muted">
          {t('operatorSettings.branding.notSaved', { file: chosen.file.name })}
        </p>
      ) : current ? null : (
        <p className="text-sm text-muted">{t('operatorSettings.branding.isDefault')}</p>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-danger-text">
          {problem}
        </p>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={TYPES.join(',')}
        className="hidden"
        tabIndex={-1}
        aria-label={name}
        data-testid={`branding-${kind}-file`}
        onChange={(e) => {
          choose(e.target.files?.[0]);
          // the same file can be chosen again after an error
          e.target.value = '';
        }}
      />
      <div className="flex flex-wrap gap-2">
        {chosen ? (
          <>
            <Button variant="primary" onClick={() => save(chosen)}>
              {t('operatorSettings.branding.use')}
            </Button>
            <Button onClick={() => setChosen(null)}>{t('operatorSettings.branding.cancel')}</Button>
          </>
        ) : null}
        <Button
          onClick={() => input.current?.click()}
          aria-label={`${t('operatorSettings.branding.choose')}: ${name}`}
          aria-describedby={hintId}
        >
          <ImageUp aria-hidden className="size-4" />
          {t('operatorSettings.branding.choose')}
        </Button>
        {current && !chosen ? (
          <Button
            aria-label={`${t('operatorSettings.branding.useDefault')}: ${name}`}
            onClick={() =>
              change(
                t('operatorSettings.branding.defaultTitle'),
                t('operatorSettings.branding.defaultText'),
                t('operatorSettings.branding.useDefault'),
                t('operatorSettings.branding.defaultDone'),
              )((code) => operatorSettingsApi.useDefaultImage(tab.etag, kind, code))
            }
          >
            {t('operatorSettings.branding.useDefault')}
          </Button>
        ) : null}
      </div>
    </SettingsCard>
  );
}

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // "data:image/png;base64,...."
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('unreadable file'));
    reader.readAsDataURL(file);
  });
}
