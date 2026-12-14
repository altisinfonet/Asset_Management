import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  Text as RNText,
  View,
} from 'react-native';
import { formatDay } from '@/lib/asset-card';
import { UNDO_SECONDS } from '@/lib/custody';
import {
  assignDraft,
  expiryBadge,
  expiryState,
  explainLicenseFailure,
  freeDraft,
  type HeldLicence,
  heldLicences,
  type Holder,
  type License,
  type LicenseSeat,
  queueId,
  undoSeat,
  undoSeatFailureText,
} from '@/lib/licenses';
import type { OutboxValue } from '@/lib/outbox-context';
import { Badge, Banner, Button, Card, Icon, type IconName, Text } from '@/ui/kit';
import { type Tone, useTheme } from '@/ui/theme';
import { AddLicenceSheet, type PickOutcome } from './AddLicenceSheet';
import { instantDay } from '@/lib/time-zone';

/** The smallest tap target of the section (dp). */
export const TARGET = 48;

type Outbox = Pick<OutboxValue, 'submit' | 'onSettled' | 'snapshot'>;

/** What the section says after a seat was given or freed (or could not be). */
interface Message {
  tone: Tone;
  title: string;
  body?: string;
  /** Undo of a seat just given or freed, offered for 10 seconds from `at`. */
  undo?: { kind: 'license-assign' | 'license-free'; seat: LicenseSeat; at: number };
}

/**
 * **Licences** of an asset (on its card) or of a person (the person view): the seats held now, each
 * with its product, publisher, Expired / Expiring soon (as the web) and "since <date>". Shown with
 * `license:read`; nothing at all when there are none, unless the user may add one (`license:manage`) or
 * the screen is about licences (`alwaysShow`), then a quiet "No licences".
 *
 * With `license:manage`: **Add licence** opens the bottom sheet (search, seats used, full and
 * over-assigned licences disabled with the reason) and each seat has **Free seat** with a confirm.
 * Both go through the retry queue (ED-47 / ED-49: one `Idempotency-Key`, exactly once): sent at once;
 * kept and sent later when nothing came back; a refusal is never queued and is shown with the API's
 * words. A seat given or freed offers **Undo** for 10 seconds, as the custody actions do. The list is
 * read again after every write (and when a queued one is sent later).
 */
export function LicencesSection({
  api,
  holder,
  outbox,
  canManage = false,
  alwaysShow = false,
  reloadSignal = 0,
  now = Date.now,
  newKey = () => Crypto.randomUUID(),
  testID = 'licences',
}: {
  api: TypedClient | null;
  holder: Holder;
  outbox?: Outbox | undefined;
  /** `license:manage`: Add licence and Free seat. */
  canManage?: boolean;
  /** Show "No licences" even to a reader (the person view). */
  alwaysShow?: boolean;
  /** Changes when the list should be read again (the card was pulled down, a sheet closed). */
  reloadSignal?: number;
  now?: () => number;
  newKey?: () => string;
  testID?: string;
}) {
  const t = useTheme();
  const [items, setItems] = useState<HeldLicence[] | null | 'failed'>(null);
  const [sheet, setSheet] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [freeing, setFreeing] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const live = useRef(true);
  const manage = canManage && !!outbox;
  const holderKey = queueId(holder);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const list = await heldLicences(api, holder);
      if (live.current) setItems(list);
    } catch {
      if (live.current) setItems((shown) => (Array.isArray(shown) ? shown : 'failed'));
    }
    // (read again only for another holder, not for a new label)
  }, [api, holder.type, holder.id]);

  useEffect(() => {
    void load();
  }, [load, reloadSignal]);

  const say = useCallback((m: Message | null) => {
    setMessage(m);
    if (m) AccessibilityInfo.announceForAccessibility([m.title, m.body].filter(Boolean).join('. '));
  }, []);

  // A licence action of this holder saved offline and sent later: the list follows, a refusal is said.
  const onSettled = outbox?.onSettled;
  useEffect(() => {
    if (!onSettled) return;
    return onSettled((entry, outcome) => {
      if (entry.assetId !== holderKey || !entry.kind.startsWith('license-')) return;
      if (outcome.status === 'queued' || !live.current) return;
      void load();
      if (outcome.status === 'done') {
        say({ tone: 'success', title: 'Sent', body: entry.summary });
      } else {
        const why = explainLicenseFailure(outcome.error);
        say({ tone: 'danger', title: why.title, body: `${entry.summary}: ${why.body}` });
      }
    });
  }, [onSettled, holderKey, load, say]);

  /** Gives a seat (from the sheet): done, saved for later, or refused (the sheet shows why). */
  const give = async (license: License): Promise<PickOutcome> => {
    if (!outbox) return { refused: { title: 'Not possible', body: 'The queue is not open yet.' } };
    let outcome;
    try {
      outcome = await outbox.submit(assignDraft(license, holder, newKey()));
    } catch {
      return { refused: { title: 'Not possible', body: 'The queue is not open yet. Try again.' } };
    }
    if (!live.current) return 'done';
    if (outcome.status === 'refused') {
      void load();
      return { refused: explainLicenseFailure(outcome.error) };
    }
    if (outcome.status === 'queued') {
      say({
        tone: 'info',
        title: 'Saved on this phone',
        body: `${outcome.entry.summary}: sent when the connection is back. Nothing is applied twice.`,
      });
      return 'queued';
    }
    const seat = (outcome.done as { data?: unknown }).data as LicenseSeat | undefined;
    const replayed = (outcome.done as { replayed?: boolean }).replayed === true;
    say({
      tone: 'success',
      title: 'Seat given',
      body: `${license.name} to ${holder.label}.`,
      ...(seat?.id && !replayed ? { undo: { kind: 'license-assign', seat, at: now() } } : {}),
    });
    void load();
    return 'done';
  };

  const free = async (held: HeldLicence) => {
    if (!outbox) return;
    setConfirming(null);
    setFreeing(held.seat.id);
    let outcome;
    try {
      outcome = await outbox.submit(freeDraft(held.seat, holder, newKey()));
    } catch {
      setFreeing(null);
      say({ tone: 'danger', title: 'Not possible', body: 'The queue is not open yet. Try again.' });
      return;
    }
    if (!live.current) return;
    setFreeing(null);
    if (outcome.status === 'refused') {
      const why = explainLicenseFailure(outcome.error);
      say({ tone: 'danger', title: why.title, body: why.body });
    } else if (outcome.status === 'queued') {
      say({
        tone: 'info',
        title: 'Saved on this phone',
        body: `${outcome.entry.summary}: sent when the connection is back. Nothing is applied twice.`,
      });
      return;
    } else {
      const replayed = (outcome.done as { replayed?: boolean }).replayed === true;
      say({
        tone: 'success',
        title: 'Seat freed',
        body: `${held.seat.license_name} is no longer held by ${holder.label}.`,
        ...(!replayed ? { undo: { kind: 'license-free', seat: held.seat, at: now() } } : {}),
      });
    }
    void load();
  };

  const list = Array.isArray(items) ? items : [];
  const pendingHere = outbox?.snapshot.entries.filter(
    (e) => e.assetId === holderKey && e.kind.startsWith('license-'),
  );
  if (items === null && !alwaysShow) return null;
  if (items === 'failed' && !manage && !alwaysShow) return null;
  if (list.length === 0 && items !== 'failed' && !manage && !alwaysShow && !message) return null;

  return (
    <Card style={{ gap: t.space[3] }}>
      <View
        testID={testID}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], minHeight: 28 }}
      >
        <Icon name="key" size={18} color={t.colors.violet.text} />
        <Text variant="title" style={{ fontSize: 15, lineHeight: 22, flex: 1 }}>
          Licences
        </Text>
        {list.length > 0 ? (
          <Text muted variant="caption" testID={`${testID}-count`}>
            {String(list.length)}
          </Text>
        ) : null}
      </View>

      {message ? (
        <MessageBanner
          message={message}
          now={now}
          api={api}
          newKey={newKey}
          onUndone={(text, ok) => {
            say({
              tone: ok ? 'success' : 'danger',
              title: ok ? 'Undone' : 'Not undone',
              body: text,
            });
            void load();
          }}
          testID={`${testID}-message`}
        />
      ) : null}

      {pendingHere && pendingHere.length > 0 ? (
        <Text muted variant="caption" testID={`${testID}-pending`}>
          {pendingHere.length === 1
            ? '1 licence action is waiting to send.'
            : `${pendingHere.length} licence actions are waiting to send.`}
        </Text>
      ) : null}

      {items === null ? (
        <ActivityIndicator
          accessibilityLabel="Loading the licences"
          color={t.colors.primary.solid}
        />
      ) : items === 'failed' ? (
        <Text muted testID={`${testID}-failed`}>
          The licences could not be read. Pull down to try again.
        </Text>
      ) : list.length === 0 ? (
        <Text muted testID={`${testID}-none`}>
          No licences
        </Text>
      ) : (
        <View>
          {list.map((held, i) => (
            <SeatRow
              key={held.seat.id}
              held={held}
              last={i === list.length - 1}
              manage={manage}
              confirming={confirming === held.seat.id}
              busy={freeing === held.seat.id}
              onAsk={() => setConfirming(held.seat.id)}
              onCancel={() => setConfirming(null)}
              onFree={() => void free(held)}
              testID={`${testID}-seat-${held.seat.id}`}
            />
          ))}
        </View>
      )}

      {manage ? (
        <Button
          label="Add licence"
          icon="plus"
          onPress={() => {
            setMessage(null);
            setSheet(true);
          }}
          accessibilityHint={`Gives ${holder.label} a seat of a licence`}
          testID={`${testID}-add`}
        />
      ) : null}

      {manage ? (
        <AddLicenceSheet
          visible={sheet}
          api={api}
          holder={holder}
          heldIds={new Set(list.map((h) => h.seat.license_id))}
          onGive={give}
          onClose={() => setSheet(false)}
        />
      ) : null}
    </Card>
  );
}

/** One seat: product, publisher, expiry badge, since; Free seat with its confirm for managers. */
function SeatRow({
  held,
  last,
  manage,
  confirming,
  busy,
  onAsk,
  onCancel,
  onFree,
  testID,
}: {
  held: HeldLicence;
  last: boolean;
  manage: boolean;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onFree: () => void;
  testID: string;
}) {
  const t = useTheme();
  const badge = held.license ? expiryBadge(expiryState(held.license)) : null;
  const since = `since ${formatDay(instantDay(held.seat.assigned_at))}`;
  const label = [held.seat.license_name, held.publisher, badge?.label, since]
    .filter(Boolean)
    .join(', ');
  return (
    <View
      testID={testID}
      style={{
        gap: t.space[2],
        paddingVertical: t.space[3],
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.colors.border,
      }}
    >
      <View accessible accessibilityLabel={label} style={{ gap: 2 }}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: t.space[2],
            justifyContent: 'space-between',
          }}
        >
          <RNText
            style={[
              t.text.body,
              t.font.semibold,
              { color: t.colors.text, fontSize: 15, flexShrink: 1 },
            ]}
          >
            {held.seat.license_name}
          </RNText>
          {badge ? (
            <Badge label={badge.label} tone={badge.tone} testID={`${testID}-expiry`} />
          ) : null}
        </View>
        <RNText style={[t.text.caption, t.font.regular, { color: t.colors.muted }]}>
          {[held.publisher, since].filter(Boolean).join(' · ')}
        </RNText>
      </View>
      {manage && !confirming ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <SmallButton
            label="Free seat"
            icon="log-out"
            onPress={onAsk}
            loading={busy}
            accessibilityLabel={`Free seat of ${held.seat.license_name}`}
            testID={`${testID}-free`}
          />
        </View>
      ) : null}
      {manage && confirming ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ gap: t.space[2] }}
          testID={`${testID}-confirm`}
        >
          <Text style={{ fontSize: 14 }}>
            {`Free this seat of ${held.seat.license_name}? It goes back to the licence; the history keeps it.`}
          </Text>
          <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
            <SmallButton
              label="Free seat"
              variant="danger"
              onPress={onFree}
              accessibilityLabel={`Yes, free the seat of ${held.seat.license_name}`}
              testID={`${testID}-free-confirm`}
            />
            <SmallButton label="Keep" onPress={onCancel} testID={`${testID}-free-cancel`} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** The result of the last write, with Undo (and its seconds) while it is offered. */
function MessageBanner({
  message,
  now,
  api,
  newKey,
  onUndone,
  testID,
}: {
  message: Message;
  now: () => number;
  api: TypedClient | null;
  newKey: () => string;
  onUndone: (text: string, ok: boolean) => void;
  testID: string;
}) {
  const t = useTheme();
  const undo = message.undo;
  const left = undo ? Math.max(0, UNDO_SECONDS - Math.floor((now() - undo.at) / 1000)) : 0;
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());

  useEffect(() => {
    if (!undo || left <= 0) return;
    const timer = setTimeout(() => tick((n) => n + 1), 1000);
    return () => clearTimeout(timer);
  });

  const runUndo = async () => {
    if (!undo || !api) return;
    setBusy(true);
    try {
      await undoSeat(api, { kind: undo.kind, seat: undo.seat }, key.current);
      onUndone(
        undo.kind === 'license-assign'
          ? `The seat of ${undo.seat.license_name} was freed again.`
          : `The seat of ${undo.seat.license_name} was given back.`,
        true,
      );
    } catch (err) {
      onUndone(undoSeatFailureText(err), false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: t.space[2] }}>
      <Banner tone={message.tone} title={message.title} testID={testID}>
        {message.body}
      </Banner>
      {undo && (left > 0 || busy) && api ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <SmallButton
            label={`Undo (${left}s)`}
            icon="rotate-ccw"
            loading={busy}
            onPress={() => void runUndo()}
            accessibilityLabel="Undo"
            accessibilityHint={`You can undo this for ${UNDO_SECONDS} seconds`}
            testID={`${testID}-undo`}
          />
        </View>
      ) : null}
    </View>
  );
}

/** A compact button at least 48 dp tall (the section's actions). */
export function SmallButton({
  label,
  onPress,
  icon,
  variant = 'secondary',
  loading,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  variant?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  const inactive = !!disabled || !!loading;
  const palette =
    variant === 'primary'
      ? { bg: t.colors.primary.solid, fg: t.colors.primary.on, border: t.colors.primary.solid }
      : variant === 'danger'
        ? { bg: t.colors.danger.solid, fg: t.colors.danger.on, border: t.colors.danger.solid }
        : { bg: 'transparent', fg: t.colors.text, border: t.colors.borderStrong };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: t.space[2],
        paddingHorizontal: t.space[4],
        borderRadius: t.radius.button,
        borderWidth: 1.5,
        borderColor: palette.border,
        backgroundColor: palette.bg,
        opacity: inactive ? 0.55 : pressed ? 0.85 : 1,
      })}
    >
      {loading ? <ActivityIndicator color={palette.fg} /> : null}
      {icon && !loading ? <Icon name={icon} size={18} color={palette.fg} /> : null}
      <RNText style={[t.text.body, t.font.semibold, { color: palette.fg, fontSize: 15 }]}>
        {label}
      </RNText>
    </Pressable>
  );
}
