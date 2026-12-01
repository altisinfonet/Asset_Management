import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text as RNText, View } from 'react-native';
import type { Choice } from '@/lib/custody-api';
import { Chip } from './controls';
import { ListItem, Text, TextField } from './kit';
import { useTheme } from './theme';

/**
 * A type-ahead picker (the check-out's assignee, a location, another asset): a search field, the
 * matches as 44 pt rows, and, before anything is typed, the recent choices (MOB-04 "recent"). The
 * search runs against the API under the caller's permissions and location scope; a failed search
 * says so instead of showing an empty list.
 */
export function SearchPicker({
  label,
  value,
  onChange,
  search,
  recent = [],
  placeholder,
  error,
  emptyText = 'Nothing matches.',
  clearLabel,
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
  /** Offer a "keep / none" choice that sets the value to null (shown when a value is chosen). */
  clearLabel?: string;
  testID?: string;
}) {
  const t = useTheme();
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

  if (value && !editing) {
    return (
      <View style={{ gap: t.space[1] }} testID={testID}>
        <RNText style={[t.text.caption, { color: t.colors.text, fontWeight: t.weight.medium }]}>
          {label}
        </RNText>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], flexWrap: 'wrap' }}
        >
          <View style={{ flex: 1, minWidth: 140 }}>
            <Text testID={testID ? `${testID}-value` : undefined}>{value.label}</Text>
            {value.detail ? (
              <Text variant="caption" muted>
                {value.detail}
              </Text>
            ) : null}
          </View>
          <Chip
            label="Change"
            accessibilityHint={`Choose another ${label.toLowerCase()}`}
            onPress={() => {
              setEditing(true);
              setQuery('');
            }}
            testID={testID ? `${testID}-change` : undefined}
          />
          {clearLabel ? (
            <Chip
              label={clearLabel}
              onPress={() => onChange(null)}
              testID={testID ? `${testID}-clear` : undefined}
            />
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
  return (
    <View style={{ gap: t.space[2] }} testID={testID}>
      <TextField
        label={label}
        value={query}
        onChangeText={setQuery}
        placeholder={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        error={error ?? null}
        testID={testID ? `${testID}-search` : undefined}
      />
      {value ? (
        <Chip
          label={`Keep ${value.label}`}
          onPress={() => setEditing(false)}
          testID={testID ? `${testID}-keep` : undefined}
        />
      ) : null}
      {!query.trim() && recent.length > 0 ? (
        <View>
          <Text variant="caption" muted>
            Recent
          </Text>
          {recent.map((c) => (
            <ListItem
              key={`recent-${c.id}`}
              title={c.label}
              subtitle={c.detail ?? 'Recent'}
              onPress={() => {
                onChange(c);
                setEditing(false);
              }}
              testID={testID ? `${testID}-recent-${c.id}` : undefined}
            />
          ))}
        </View>
      ) : null}
      {loading ? (
        <ActivityIndicator accessibilityLabel="Searching" color={t.colors.primary.solid} />
      ) : null}
      {failed ? (
        <Text muted testID={testID ? `${testID}-failed` : undefined}>
          Could not search. Check the connection and try again.
        </Text>
      ) : null}
      {shown?.length === 0 && !loading && !failed ? <Text muted>{emptyText}</Text> : null}
      {shown?.map((c) => (
        <ListItem
          key={c.id}
          title={c.label}
          subtitle={c.detail ?? null}
          onPress={() => {
            onChange(c);
            setEditing(false);
          }}
          testID={testID ? `${testID}-option-${c.id}` : undefined}
        />
      ))}
    </View>
  );
}
