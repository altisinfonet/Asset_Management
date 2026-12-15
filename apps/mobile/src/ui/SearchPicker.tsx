import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, TextInput, View } from 'react-native';
import { useI18n } from '@/i18n';
import type { Choice } from '@/lib/custody-api';
import { Chip } from './controls';
import { Avatar, Icon, type IconName, ListItem, Text } from './kit';
import { useTheme } from './theme';

/** The Remove button's height (dp), the size of a tap target. */
const REMOVE_TARGET = 48;

/**
 * A type-ahead picker (the check-out's assignee, a location, another asset): a search field, the
 * matches as 44 pt rows, and, before anything is typed, the recent choices (MOB-04 "recent"). The
 * search runs against the API under the caller's permissions and location scope; a failed search
 * says so instead of showing an empty list. Restyled in 0.3.6 (ED-55): a search field with its icon,
 * the matches in a card, the recent people as avatar buttons, the chosen value in a select-like box.
 */
export function SearchPicker({
  label,
  value,
  onChange,
  search,
  recent = [],
  placeholder,
  error,
  emptyText,
  clearable,
  icon,
  testID,
}: {
  label: string;
  value: Choice | null;
  onChange: (value: Choice | null) => void;
  search: (q: string) => Promise<Choice[]>;
  recent?: Choice[];
  placeholder?: string;
  error?: string | null;
  emptyText?: string;
  /**
   * An optional field: a **Remove** button next to **Change** empties it (the value becomes null and the
   * search field with its placeholder is back). Founder request 2026-12-04: it read "None", which did
   * not say that it clears the chosen value.
   */
  clearable?: boolean;
  /** A line icon for the result rows (a person, a place, an asset). */
  icon?: IconName;
  testID?: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [editing, setEditing] = useState(!value);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Choice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);
  const searchRef = useRef(search);
  searchRef.current = search;

  // A value set from outside (a default that arrived later) is shown as chosen.
  const valueId = value?.id ?? null;
  useEffect(() => {
    if (valueId) setEditing(false);
  }, [valueId]);

  useEffect(() => {
    if (!editing) return;
    const q = query.trim();
    const ticket = ++latest.current;
    const timer = setTimeout(
      () => {
        setLoading(true);
        searchRef
          .current(q)
          .then((found) => {
            if (ticket !== latest.current) return;
            setResults(found);
            setFailed(false);
          })
          .catch(() => {
            if (ticket !== latest.current) return;
            setResults(null);
            setFailed(true);
          })
          .finally(() => {
            if (ticket === latest.current) setLoading(false);
          });
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [query, editing]);

  const caption = (
    <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>{label}</RNText>
  );

  if (value && !editing) {
    return (
      <View style={{ gap: t.space[2] }} testID={testID}>
        {caption}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.space[2],
            flexWrap: 'wrap',
            minHeight: t.size.input,
            paddingLeft: t.space[4],
            paddingRight: t.space[1],
            paddingVertical: t.space[1],
            backgroundColor: t.colors.sunken,
            borderColor: t.colors.borderStrong,
            borderWidth: 1.5,
            borderRadius: t.radius.button,
          }}
        >
          {icon ? <Icon name={icon} size={18} color={t.colors.muted} /> : null}
          {/* Narrow, so Change and Remove stay on its row on a phone (they wrap with large text). */}
          <View style={{ flex: 1, minWidth: 64 }}>
            <Text testID={testID ? `${testID}-value` : undefined} style={t.font.medium}>
              {value.label}
            </Text>
            {value.detail ? (
              <Text variant="caption" muted>
                {value.detail}
              </Text>
            ) : null}
          </View>
          <Chip
            label={i18n.t('common.change')}
            accessibilityHint={i18n.t('ui.searchPicker.changeHint', { label: label.toLowerCase() })}
            onPress={() => {
              setEditing(true);
              setQuery('');
            }}
            testID={testID ? `${testID}-change` : undefined}
          />
          {clearable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={i18n.t('ui.searchPicker.removeLabel', { value: value.label })}
              accessibilityHint={i18n.t('ui.searchPicker.removeHint', {
                label: label.toLowerCase(),
              })}
              onPress={() => {
                onChange(null);
                setQuery('');
                setEditing(true);
              }}
              testID={testID ? `${testID}-clear` : undefined}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                minHeight: REMOVE_TARGET,
                paddingLeft: t.space[2],
                paddingRight: t.space[3],
                borderRadius: t.radius.full,
                borderWidth: 1.5,
                borderColor: t.colors.borderStrong,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="x" size={16} color={t.colors.muted} />
              <RNText
                style={[t.text.caption, t.font.semibold, { color: t.colors.text, fontSize: 14 }]}
              >
                {i18n.t('ui.searchPicker.remove')}
              </RNText>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  const shown = query.trim()
    ? (results ?? [])
    : results && results.length > 0 && recent.length === 0
      ? results
      : null;
  const pick = (c: Choice) => {
    onChange(c);
    setEditing(false);
  };
  return (
    <View style={{ gap: t.space[2] }} testID={testID}>
      {caption}
      <View style={{ justifyContent: 'center' }}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={t.colors.muted}
          selectionColor={t.colors.focus}
          keyboardAppearance={t.scheme}
          value={query}
          onChangeText={setQuery}
          placeholder={placeholder}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          testID={testID ? `${testID}-search` : undefined}
          style={[
            t.text.body,
            t.font.medium,
            {
              minHeight: t.size.input,
              color: t.colors.text,
              backgroundColor: t.colors.sunken,
              borderColor: error ? t.colors.danger.text : t.colors.borderStrong,
              borderWidth: 1.5,
              borderRadius: t.radius.button,
              paddingLeft: 44,
              paddingRight: t.space[4],
              paddingVertical: t.space[3],
            },
          ]}
        />
        <View pointerEvents="none" style={{ position: 'absolute', left: 14 }}>
          <Icon name="search" size={20} color={t.colors.muted} />
        </View>
      </View>
      {error ? (
        <RNText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[t.text.caption, t.font.medium, { color: t.colors.danger.text }]}
        >
          {error}
        </RNText>
      ) : null}
      {value ? (
        <Chip
          label={i18n.t('ui.searchPicker.keep', { value: value.label })}
          onPress={() => setEditing(false)}
          testID={testID ? `${testID}-keep` : undefined}
        />
      ) : null}
      {!query.trim() && recent.length > 0 ? (
        <View style={{ gap: t.space[2] }}>
          <Text variant="caption" muted>
            {i18n.t('ui.searchPicker.recent')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {recent.map((c) => (
              <Pressable
                key={`recent-${c.id}`}
                accessibilityRole="button"
                accessibilityLabel={i18n.t('ui.searchPicker.recentItem', {
                  label: c.label,
                  detail: c.detail ?? i18n.t('ui.searchPicker.recent'),
                })}
                onPress={() => pick(c)}
                testID={testID ? `${testID}-recent-${c.id}` : undefined}
                style={({ pressed }) => ({
                  width: 76,
                  minHeight: t.size.touch,
                  alignItems: 'center',
                  gap: 6,
                  paddingVertical: t.space[1],
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Avatar name={c.label} size={48} plain />
                <RNText
                  style={[
                    t.text.caption,
                    t.font.medium,
                    { color: t.colors.text, fontSize: 12, textAlign: 'center' },
                  ]}
                >
                  {c.label}
                </RNText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {loading ? (
        <ActivityIndicator
          accessibilityLabel={i18n.t('ui.searchPicker.searching')}
          color={t.colors.primary.solid}
        />
      ) : null}
      {failed ? (
        <Text muted testID={testID ? `${testID}-failed` : undefined}>
          {i18n.t('ui.searchPicker.failed')}
        </Text>
      ) : null}
      {shown?.length === 0 && !loading && !failed ? (
        <Text muted>{emptyText ?? i18n.t('ui.searchPicker.empty')}</Text>
      ) : null}
      {shown && shown.length > 0 ? (
        <View
          style={{
            backgroundColor: t.colors.surface,
            borderColor: t.colors.border,
            borderWidth: 1,
            borderRadius: t.radius.card,
            paddingHorizontal: t.space[3],
          }}
        >
          {shown.map((c, i) => (
            <ListItem
              key={c.id}
              title={c.label}
              subtitle={c.detail ?? null}
              {...(icon ? { icon, iconColor: t.colors.muted } : {})}
              last={i === shown.length - 1}
              onPress={() => pick(c)}
              testID={testID ? `${testID}-option-${c.id}` : undefined}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
