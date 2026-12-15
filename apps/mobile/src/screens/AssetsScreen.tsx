import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Text as RNText,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '@/i18n';
import { stateTone } from '@/lib/asset-card';
import {
  ASSET_FILTERS,
  type AssetFilter,
  fetchAssets,
  type ListedAsset,
  mergePages,
} from '@/lib/assets-list';
import { Chip } from '@/ui/controls';
import { Banner, Button, Icon, ListItem, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * The Assets tab (0.3.6, ED-55): the assets in the person's scope, newest change first, a search
 * (name, tag, serial: the list's `q`), the status chips All / Available / On loan / Overdue / Not deployable
 * (the same filters as the Home counts), 25 a page with more loaded at the end of the list, pull to
 * refresh. A tap opens the asset card. Offline or on an error it says so and offers Try again; what
 * was shown stays.
 */
export function AssetsScreen({
  api,
  onOpenAsset,
  debounceMs = 300,
}: {
  api: TypedClient | null;
  onOpenAsset: (code: string) => void;
  debounceMs?: number;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<AssetFilter>('all');
  const [items, setItems] = useState<ListedAsset[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  // Only the answer to the latest request is shown (a slow page of an old search is dropped).
  const generation = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(q), debounceMs);
    return () => clearTimeout(timer);
  }, [q, debounceMs]);

  const load = useCallback(
    async (mode: 'first' | 'more' | 'refresh') => {
      if (!api) return;
      const gen = mode === 'more' ? generation.current : ++generation.current;
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      try {
        const page = await fetchAssets(api, {
          q: query,
          filter,
          cursor: mode === 'more' ? next : null,
        });
        if (gen !== generation.current) return;
        setItems((shown) =>
          mode === 'more' && shown ? mergePages(shown, page.items) : page.items,
        );
        setNext(page.next);
        setError(false);
      } catch {
        if (gen === generation.current) setError(true);
      } finally {
        if (gen === generation.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [api, query, filter, next],
  );

  // A new search or chip starts again from the first page.
  useEffect(() => {
    setItems(null);
    setNext(null);
    void load('first');
  }, [api, query, filter]);

  const header = (
    <View style={{ gap: t.space[4], paddingBottom: t.space[2] }}>
      <View style={{ gap: 2 }}>
        <Text variant="heading">{i18n.t('assets.title')}</Text>
        <Text muted variant="caption">
          {i18n.t('assets.scope')}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.space[2],
          minHeight: t.size.input,
          paddingHorizontal: t.space[4],
          borderRadius: t.radius.button,
          backgroundColor: t.colors.sunken,
          borderWidth: 1.5,
          borderColor: t.colors.borderStrong,
        }}
      >
        <Icon name="search" size={18} color={t.colors.muted} />
        <TextInput
          accessibilityLabel={i18n.t('assets.search.label')}
          placeholder={i18n.t('assets.search.placeholder')}
          placeholderTextColor={t.colors.muted}
          selectionColor={t.colors.focus}
          keyboardAppearance={t.scheme}
          value={q}
          onChangeText={setQ}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          testID="assets-search"
          style={[
            t.text.body,
            t.font.medium,
            { flex: 1, color: t.colors.text, minHeight: t.size.touch },
          ]}
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: t.space[2] }}
      >
        {ASSET_FILTERS.map((f) => (
          <Chip
            key={f.key}
            label={f.label}
            selected={filter === f.key}
            onPress={() => setFilter(f.key)}
            testID={`assets-filter-${f.key}`}
          />
        ))}
      </ScrollView>
      {error ? (
        <View style={{ gap: t.space[2] }}>
          <Banner tone="warning" title={i18n.t('assets.list.errorTitle')} testID="assets-error">
            {i18n.t('assets.list.errorBody')}
          </Banner>
          <Button
            label={i18n.t('common.retry')}
            variant="secondary"
            size="regular"
            icon="refresh-cw"
            onPress={() => void load(items ? 'refresh' : 'first')}
            testID="assets-retry"
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: t.colors.bg }}
      testID="assets-screen"
    >
      <FlatList
        data={items ?? []}
        keyExtractor={(a) => a.id}
        testID="assets-list"
        ListHeaderComponent={header}
        contentContainerStyle={{
          paddingHorizontal: t.space[5],
          paddingTop: t.space[3],
          paddingBottom: t.space[8],
          flexGrow: 1,
        }}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (next && !loading && !error) void load('more');
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={t.colors.primary.solid}
            colors={[t.colors.primary.solid]}
            progressBackgroundColor={t.colors.surface}
          />
        }
        renderItem={({ item: a }) => {
          const status = a.status;
          const overdue = a.current_assignment?.overdue;
          const tone = overdue ? 'danger' : status ? stateTone(status.state_type) : 'neutral';
          const code = a.label_code;
          return (
            <ListItem
              title={a.name ?? a.asset_tag}
              subtitle={a.asset_tag}
              mono
              icon="box"
              iconColor={t.colors[tone].text}
              badge={
                overdue
                  ? { label: i18n.t('assets.overdue'), tone: 'danger' }
                  : status
                    ? { label: status.name, tone }
                    : null
              }
              {...(code
                ? {
                    onPress: () => onOpenAsset(code),
                    accessibilityHint: i18n.t('assets.list.rowHint'),
                  }
                : {})}
              testID={`asset-row-${a.asset_tag}`}
            />
          );
        }}
        ListEmptyComponent={
          items === null ? (
            loading ? (
              <ActivityIndicator
                accessibilityLabel={i18n.t('assets.list.loading')}
                color={t.colors.primary.solid}
                style={{ marginTop: t.space[6] }}
              />
            ) : undefined
          ) : (
            <View style={{ alignItems: 'center', gap: t.space[2], marginTop: t.space[8] }}>
              <Icon name="inbox" size={28} color={t.colors.muted} />
              <RNText style={[t.text.body, t.font.medium, { color: t.colors.muted }]}>
                {query.trim() || filter !== 'all'
                  ? i18n.t('assets.list.noMatch')
                  : i18n.t('assets.list.none')}
              </RNText>
            </View>
          )
        }
        ListFooterComponent={
          items && next ? (
            <ActivityIndicator
              accessibilityLabel={i18n.t('assets.list.loadingMore')}
              color={t.colors.primary.solid}
              style={{ marginVertical: t.space[4] }}
            />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
