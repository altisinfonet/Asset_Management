import type { TypedClient } from '@assettracker/api-client';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '@/i18n';
import type { OutboxValue } from '@/lib/outbox-context';
import { Avatar, BackLink, Banner, Screen, Text } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { LicencesSection } from './LicencesSection';

/**
 * A person on the phone (0.5.1, kept minimal): name and email, and the **Licences** the person holds
 * (with **Add licence** and **Free seat** for `license:manage`). Opened from the loan desk's borrower and
 * from the holder on an asset card. `GET /v1/people/{id}` under the caller's scope; a person it cannot
 * read keeps the name it was opened with.
 */
export function PersonScreen({
  api,
  personId,
  name,
  outbox,
  canReadLicenses,
  canManageLicenses = false,
  onBack,
  onViewQueue,
  backLabel,
}: {
  api: TypedClient | null;
  personId: string;
  /** The name it was opened with (shown at once). */
  name?: string | null;
  outbox?: OutboxValue;
  canReadLicenses: boolean;
  canManageLicenses?: boolean;
  onBack: () => void;
  onViewQueue?: () => void;
  backLabel?: string;
}) {
  const i18n = useI18n();
  const [person, setPerson] = useState<{ name: string; detail: string | null } | null>(
    name ? { name, detail: null } : null,
  );
  const [signal, setSignal] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (!api) return;
    void (async () => {
      try {
        const { data } = await api.GET('/v1/people/{id}', { params: { path: { id: personId } } });
        if (data && live.current)
          setPerson({
            name: data.display_name,
            detail: data.email ?? data.employee_ref ?? null,
          });
      } catch {
        // outside the scope or offline: the name it was opened with stays
      }
    })();
  }, [api, personId, signal]);

  const shown = person?.name ?? i18n.t('custody.person.fallbackName');
  return (
    <Screen
      testID="person-screen"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        setSignal((n) => n + 1);
        setTimeout(() => {
          if (live.current) setRefreshing(false);
        }, 300);
      }}
    >
      <BackLink label={backLabel ?? i18n.t('common.back')} onPress={onBack} testID="person-back" />
      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          assetId={`person:${personId}`}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar name={shown} size={56} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" testID="person-name" style={{ fontSize: 22, lineHeight: 28 }}>
            {shown}
          </Text>
          {person?.detail ? (
            <Text muted variant="caption" testID="person-detail">
              {person.detail}
            </Text>
          ) : null}
        </View>
      </View>
      {canReadLicenses ? (
        <LicencesSection
          api={api}
          holder={{ type: 'person', id: personId, label: shown }}
          outbox={outbox}
          canManage={canManageLicenses}
          alwaysShow
          reloadSignal={signal}
          testID="person-licences"
        />
      ) : (
        <Banner tone="info" testID="person-no-licences">
          {i18n.t('custody.person.noLicences')}
        </Banner>
      )}
    </Screen>
  );
}
