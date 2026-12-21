'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/i18n';
import { BrandingTab } from './branding-tab';
import { EmailTab } from './email-tab';
import { GeneralTab } from './general-tab';
import { StorageTab } from './storage-tab';

const TABS = ['email', 'branding', 'general', 'storage'] as const;
type TabName = (typeof TABS)[number];
const nameOf = (value: string | null): TabName => TABS.find((name) => name === value) ?? 'email';

/** Operator console -> Settings (ED-101). Each tab reads and saves on its own; the address keeps the open one. */
export function SettingsScreen() {
  const { t } = useI18n();
  const asked = useSearchParams().get('tab');
  const [tab, setTab] = useState<TabName>(nameOf(asked));
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a link or Back changes the address, not the state
  useEffect(() => setTab(nameOf(asked)), [asked]);
  const choose = (value: string) => {
    setTab(nameOf(value));
    window.history.replaceState(null, '', `?tab=${value}`);
  };
  return (
    <>
      <PageTitle title={t('operatorSettings.title')} />
      <PageHeader
        title={t('operatorSettings.title')}
        description={t('operatorSettings.description')}
      />
      <Tabs value={tab} onValueChange={choose} className="max-w-3xl">
        <TabsList aria-label={t('operatorSettings.tabsLabel')}>
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {t(`operatorSettings.tabs.${name}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="email">
          <EmailTab />
        </TabsContent>
        <TabsContent value="branding">
          <BrandingTab />
        </TabsContent>
        <TabsContent value="general">
          <GeneralTab />
        </TabsContent>
        <TabsContent value="storage">
          <StorageTab />
        </TabsContent>
      </Tabs>
      <p className="mt-6 max-w-3xl text-sm text-muted">{t('operatorSettings.notHere')}</p>
    </>
  );
}
