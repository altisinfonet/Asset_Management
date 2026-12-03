import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { isOtherDone } from '@/lib/actions';
import { type Choice, searchLocations } from '@/lib/custody-api';
import type { OutboxValue } from '@/lib/outbox-context';
import { explainStocktakeFailure, type Stocktake } from '@/lib/stocktake';
import { listSavedFilters, type SavedFilter, startDraft } from '@/lib/stocktake-api';
import { Segmented } from '@/ui/controls';
import { BackLink, Banner, Button, Card, Screen, Text, TextField } from '@/ui/kit';
import { StepNumber } from '@/ui/ScanStrip';
import { SearchPicker } from '@/ui/SearchPicker';
import { useTheme } from '@/ui/theme';

type By = 'place' | 'filter';

/**
 * MOB-06 "New stocktake": what to count, **a place** (with everything below it, or the place only) or
 * **a saved filter** of the asset list (the person's own and the shared ones), an optional name, then
 * **Start**: `POST /v1/stocktakes` through the retry queue (the expected set is taken by the server at
 * that moment). A person limited to some locations always names a place (the server requires it; a
 * saved filter then narrows it). Without an answer the start is kept and sent later; the list says so.
 */
export function NewStocktakeScreen({
  api,
  outbox,
  limited,
  onBack,
  onStarted,
  onQueued,
}: {
  api: TypedClient | null;
  outbox: OutboxValue;
  /** The person's role is limited to some locations (`Me.location_scope`). */
  limited: boolean;
  onBack: () => void;
  onStarted: (s: Stocktake) => void;
  onQueued: () => void;
}) {
  const t = useTheme();
  const [by, setBy] = useState<By>('place');
  const [place, setPlace] = useState<Choice | null>(null);
  const [below, setBelow] = useState<'yes' | 'no'>('yes');
  const [filters, setFilters] = useState<SavedFilter[] | null>(null);
  const [filter, setFilter] = useState<string>('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const key = useRef(Crypto.randomUUID());
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (by !== 'filter' || filters || !api) return;
    void listSavedFilters(api)
      .then((f) => live.current && setFilters(f))
      .catch(() => live.current && setFilters([]));
  }, [by, filters, api]);

  const chosenFilter = filters?.find((f) => f.id === filter) ?? null;
  const needsPlace = by === 'place' || limited;
  const ready = (!needsPlace || !!place) && (by === 'place' || !!chosenFilter);

  const start = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await outbox.submit(
        startDraft(
          {
            name,
            locationId: needsPlace ? (place?.id ?? null) : null,
            locationName: needsPlace ? (place?.label ?? null) : null,
            includeSublocations: below === 'yes',
            savedViewId: by === 'filter' ? (chosenFilter?.id ?? null) : null,
            savedViewName: by === 'filter' ? (chosenFilter?.name ?? null) : null,
          },
          key.current,
        ),
      );
      if (outcome.status === 'done') {
        const made = isOtherDone(outcome.done) ? (outcome.done.data as Stocktake) : null;
        if (made) onStarted(made);
        else onQueued();
      } else if (outcome.status === 'queued') {
        onQueued();
      } else {
        // Refused: nothing was started, so the next try is a new request with a new key.
        key.current = Crypto.randomUUID();
        if (live.current) setError(explainStocktakeFailure(outcome.error));
      }
    } catch (err) {
      if (live.current) setError(explainStocktakeFailure(err));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  return (
    <Screen testID="new-stocktake-screen">
      <View style={{ gap: t.space[1] }}>
        <BackLink
          label="Back"
          accessibilityLabel="Back"
          onPress={onBack}
          testID="new-stocktake-back"
        />
        <Text variant="heading">New stocktake</Text>
      </View>

      <Card
        style={{
          flexDirection: 'row',
          gap: t.space[3],
          borderColor: ready ? t.colors.border : t.colors.brand.start,
          borderWidth: ready ? 1 : 1.5,
        }}
      >
        <StepNumber n={1} state={ready ? 'done' : 'current'} />
        <View style={{ flex: 1, gap: t.space[3] }}>
          <Segmented
            label="What to count"
            options={[
              { value: 'place', label: 'A place' },
              { value: 'filter', label: 'A saved filter' },
            ]}
            value={by}
            onChange={(v) => {
              setBy(v);
              setError(null);
            }}
            testID="new-stocktake-by"
          />

          {needsPlace ? (
            <>
              <SearchPicker
                label={by === 'filter' ? 'Place (your role is limited to some locations)' : 'Place'}
                value={place}
                onChange={setPlace}
                search={(q) =>
                  api ? searchLocations(api, q) : Promise.reject(new Error('offline'))
                }
                placeholder="Search locations"
                testID="new-stocktake-place"
              />
              <Segmented
                label="Rooms and shelves below it"
                options={[
                  { value: 'yes', label: 'Include them' },
                  { value: 'no', label: 'This place only' },
                ]}
                value={below}
                onChange={setBelow}
                testID="new-stocktake-below"
              />
            </>
          ) : null}

          {by === 'filter' ? (
            filters === null ? (
              <Text muted>Loading the saved filters…</Text>
            ) : filters.length === 0 ? (
              <Text muted testID="new-stocktake-no-filters">
                There is no saved filter. Save a filter of the asset list in the web app first.
              </Text>
            ) : (
              <Segmented
                label="Saved filter"
                options={filters.map((f) => ({
                  value: f.id,
                  label: f.shared ? `${f.name} (shared)` : f.name,
                }))}
                value={filter}
                onChange={setFilter}
                testID="new-stocktake-filter"
              />
            )
          ) : null}
        </View>
      </Card>

      <Card
        style={{
          flexDirection: 'row',
          gap: t.space[3],
          borderColor: ready ? t.colors.brand.start : t.colors.border,
          borderWidth: ready ? 1.5 : 1,
        }}
      >
        <StepNumber n={2} state={ready ? 'current' : 'next'} />
        <View style={{ flex: 1 }}>
          <TextField
            label="Name (optional)"
            hint="By default: the place or filter and today's date."
            value={name}
            onChangeText={setName}
            maxLength={200}
            testID="new-stocktake-name"
          />
        </View>
      </Card>

      {error ? (
        <Banner tone="danger" title={error.title} testID="new-stocktake-error">
          {error.body}
        </Banner>
      ) : null}

      <Button
        label="Start"
        icon="play"
        onPress={() => void start()}
        disabled={!ready}
        loading={busy}
        accessibilityHint="Takes the list of expected assets now and opens the counting screen"
        testID="new-stocktake-start"
      />
    </Screen>
  );
}
