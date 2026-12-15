import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { isOtherDone } from '@/lib/actions';
import { ltrIsolate, useI18n } from '@/i18n';
import { type Choice, searchPeople } from '@/lib/custody-api';
import {
  defaultDueDate,
  dueDateProblem,
  duePresetChips,
  lateDays,
  lentText,
  type Loan,
  loanBadge,
  type LoanerPool,
  loanRefusalText,
  notLendableStatus,
  type Person,
  returnedText,
} from '@/lib/loans';
import { rememberLabel, sentenceStart } from '@/lib/label-names';
import {
  type DeviceRef,
  deviceName,
  findBorrower,
  getPool,
  itemOf,
  listOpenLoans,
  loanDraft,
  nextDraft,
  returnDraft,
  scannedDevice,
} from '@/lib/loans-api';
import type { DraftAction, OutboxEntry, SubmitOutcome } from '@/lib/outbox';
import type { OutboxValue } from '@/lib/outbox-context';
import { problemText, resolveCode } from '@/lib/scan';
import { dayText } from '@/lib/time-zone';
import { Chip, Segmented } from '@/ui/controls';
import { BackLink, Badge, Banner, Button, Card, ListItem, Screen, Text, TextField } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { ScanStrip, StepNumber } from '@/ui/ScanStrip';
import { SearchPicker } from '@/ui/SearchPicker';
import { useTheme } from '@/ui/theme';

/**
 * MOB-07, the loaner quick flows (M3-FLOW-04; ED-49), the web desk's rules on the phone.
 *
 * **Quick check-out** (a pool): the borrower first (scan their badge, an email or badge number, or
 * search people), the due date (today + the pool's loan length, the chips **Tomorrow**, **In a week**,
 * **Pool default**, never past the pool's longest loan), then scan the devices one after another: each
 * is looked up, a device whose status cannot be lent (In repair, Broken, Retired...) is refused at once
 * naming its status, otherwise it is lent at once (`quick-checkout` with that one code and its own
 * `Idempotency-Key`, through the retry queue) and listed with its result; the server's refusals (not in
 * this pool, already out, the borrower's limit, not eligible) are listed with the desk's words.
 * **Lend next available**: the pool picks the device. **Bulk check-in**: scan devices continuously,
 * each returned at once (`loans/return`), late ones say how late. The pool's open loans are listed with
 * overdue badges and a **Check in** each. The pool's counts and its open loans are read again after
 * every loan or return, when a saved one is sent later, and when the desk is in front again (B.51).
 * Offline, a scanned label is "the scanned label" until the answer names its tag.
 */

type Mode = 'lend' | 'return';

interface Result {
  id: number;
  tone: 'success' | 'warning' | 'danger';
  text: string;
}

/** The words of one action's outcomes (kept for an action saved offline, used when it is sent). */
interface Words {
  done: (data: unknown) => string;
  refused: (err: unknown) => string;
}

const DESK_KINDS: ReadonlySet<string> = new Set(['loan', 'loan-next', 'return']);

interface Feedback {
  ok(): void;
  warn(): void;
}

const haptics: Feedback = {
  ok: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warn: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
};

const RESULT_LIMIT = 30;

export function LoanDeskScreen({
  api,
  poolId,
  initialMode,
  outbox,
  onBack,
  onViewQueue,
  onOpenPerson,
  active = true,
  feedback = haptics,
}: {
  api: TypedClient | null;
  /** The pool to lend from (none: bulk check-in only). */
  poolId?: string | null;
  initialMode: Mode;
  outbox: OutboxValue;
  onBack: () => void;
  onViewQueue?: () => void;
  /** Opens the borrower's person view (their licences, 0.5.1); given with `license:read`. */
  onOpenPerson?: (id: string, name: string) => void;
  /** The screen is in front (the camera runs only then). */
  active?: boolean;
  feedback?: Feedback;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [mode, setMode] = useState<Mode>(poolId ? initialMode : 'return');
  const [pool, setPool] = useState<LoanerPool | null>(null);
  const [poolMissing, setPoolMissing] = useState(false);
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const [borrower, setBorrower] = useState<Choice | null>(null);
  const [candidates, setCandidates] = useState<Person[] | null>(null);
  const [borrowerNote, setBorrowerNote] = useState<string | null>(null);
  const [due, setDue] = useState('');
  const dueTouched = useRef(false);
  const [dueError, setDueError] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [nextBusy, setNextBusy] = useState(false);
  const counter = useRef(0);
  const live = useRef(true);
  /** The actions saved offline in this session, by key: their line changes when they are sent. */
  const saved = useRef(new Map<string, { line: number; words: Words }>());

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const loadLoans = useCallback(async () => {
    if (!api || !poolId) return;
    try {
      const open = await listOpenLoans(api, poolId);
      if (live.current) setLoans(open);
    } catch {
      if (live.current) setLoans((l) => l ?? []);
    }
  }, [api, poolId]);

  /** The pool's counts again (the badges): a failed read keeps the ones shown. */
  const loadPool = useCallback(async () => {
    if (!api || !poolId) return;
    const found = await getPool(api, poolId);
    if (found && live.current) setPool(found);
  }, [api, poolId]);

  /** After a loan or a return: the badges and the open loans follow. */
  const reload = useCallback(() => {
    void loadPool();
    void loadLoans();
  }, [loadPool, loadLoans]);

  useEffect(() => {
    if (!api || !poolId) return;
    void (async () => {
      const found = await getPool(api, poolId);
      if (!live.current) return;
      if (!found) {
        setPoolMissing(true);
        return;
      }
      setPool(found);
      if (!dueTouched.current) setDue(defaultDueDate(found));
    })();
    void loadLoans();
  }, [api, poolId, loadLoans]);

  // In front again (back from the queue, another tab): the counts may have changed meanwhile.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) reload();
    wasActive.current = active;
  }, [active, reload]);

  // Loans and returns saved offline and sent later by the queue: their line says what happened
  // (with the tag the answer names), and the badges and open loans follow.
  const onSettled = outbox.onSettled;
  useEffect(() => {
    if (!onSettled) return;
    return onSettled((entry: OutboxEntry, outcome: SubmitOutcome) => {
      if (!DESK_KINDS.has(entry.kind) || outcome.status === 'queued') return;
      const mine = saved.current.get(entry.key);
      saved.current.delete(entry.key);
      if (outcome.status === 'done') reload();
      if (!mine || !live.current) return;
      const tone: Result['tone'] = outcome.status === 'done' ? 'success' : 'danger';
      const text =
        outcome.status === 'done'
          ? mine.words.done(isOtherDone(outcome.done) ? outcome.done.data : null)
          : mine.words.refused(outcome.error);
      setResults((r) => r.map((x) => (x.id === mine.line ? { ...x, tone, text } : x)));
    });
  }, [onSettled, reload]);

  const add = (tone: Result['tone'], text: string): number => {
    counter.current += 1;
    const id = counter.current;
    if (!live.current) return id;
    setResults((r) => [{ id, tone, text }, ...r].slice(0, RESULT_LIMIT));
    if (tone === 'success') feedback.ok();
    else feedback.warn();
    return id;
  };

  /** Submits one draft; the words of each outcome come from `words`. */
  const send = async (draft: DraftAction, words: Words): Promise<SubmitOutcome | null> => {
    let outcome: SubmitOutcome;
    try {
      outcome = await outbox.submit(draft);
    } catch (err) {
      add('danger', words.refused(err));
      return null;
    }
    if (outcome.status === 'done') {
      add('success', words.done(isOtherDone(outcome.done) ? outcome.done.data : null));
      reload();
    } else if (outcome.status === 'queued') {
      const line = add('warning', i18n.t('loans.desk.queued', { summary: draft.summary }));
      saved.current.set(draft.key, { line, words });
    } else {
      add('danger', words.refused(outcome.error));
    }
    return outcome;
  };

  // ---- the borrower --------------------------------------------------------------------------------

  const choosePerson = (person: { id: string; display_name: string }) => {
    setBorrower({ id: person.id, label: person.display_name });
    setCandidates(null);
    setBorrowerNote(null);
  };

  const scanBorrower = async (code: string) => {
    if (!api) {
      setBorrowerNote(i18n.t('loans.desk.borrower.offline'));
      feedback.warn();
      return;
    }
    try {
      const found = await findBorrower(api, code);
      if (!live.current) return;
      if (found.person) {
        choosePerson(found.person);
        feedback.ok();
      } else if (found.candidates.length > 0) {
        setCandidates(found.candidates);
        setBorrowerNote(i18n.t('loans.desk.borrower.several'));
      } else {
        setBorrowerNote(i18n.t('loans.desk.borrower.nobody', { code }));
        feedback.warn();
      }
    } catch {
      setBorrowerNote(i18n.t('loans.desk.borrower.lookupFailed'));
      feedback.warn();
    }
  };

  // ---- lending -------------------------------------------------------------------------------------

  const checkDue = (): boolean => {
    const problem = dueDateProblem(due, pool);
    setDueError(problem);
    if (problem) feedback.warn();
    return !problem;
  };

  const lend = async (code: string) => {
    if (!pool || !borrower) return;
    if (!checkDue()) return;
    let device: DeviceRef = scannedDevice(code);
    // A typed code is quoted as typed; a label code reads "the scanned label" (B.51).
    const named = device.tag === code ? i18n.t('loans.quoted', { code }) : deviceName(device);
    let statusName: string | null = null;
    let sendCode = code;
    if (api) {
      const outcome = await resolveCode(api, code);
      if (outcome.kind === 'asset') {
        const asset = outcome.result.asset;
        statusName = asset.status?.name ?? null;
        const blocked = notLendableStatus(asset);
        if (blocked) {
          add(
            'danger',
            i18n.t('loans.refusal.notDeployableStatus', {
              code: asset.asset_tag,
              status: blocked,
            }),
          );
          return;
        }
        device = { id: asset.id, tag: asset.asset_tag, labelCode: asset.label_code ?? null };
        sendCode = asset.asset_tag;
      } else if (outcome.kind === 'not-found') {
        add('danger', i18n.t('loans.refusal.noMatch', { code: named }));
        return;
      } else if (outcome.kind === 'ambiguous') {
        add('danger', i18n.t('loans.refusal.ambiguous', { code: named }));
        return;
      } else if (outcome.kind !== 'offline') {
        add(
          'danger',
          i18n.t('loans.desk.lookupFailed', {
            device: sentenceStart(deviceName(device)),
            problem: problemText(outcome).title,
          }),
        );
        return;
      }
    }
    await send(
      loanDraft({
        poolId: pool.id,
        personId: borrower.id,
        personName: borrower.label,
        code: sendCode,
        device,
        due,
        key: Crypto.randomUUID(),
      }),
      {
        done: (data) => {
          void outbox.rememberPerson({ id: borrower.id, label: borrower.label });
          const lent = itemOf(data);
          rememberLabel(device.labelCode, lent?.asset.asset_tag);
          return lentText(
            lent?.asset.asset_tag ?? sentenceStart(deviceName(device)),
            borrower.label,
            dayText(lent?.assignment.expected_return ?? due),
          );
        },
        refused: (err) =>
          loanRefusalText(
            'loan',
            err,
            sentenceStart(deviceName(device)),
            borrower.label,
            statusName,
          ),
      },
    );
  };

  const lendNext = async () => {
    if (!pool || !borrower || !checkDue()) return;
    setNextBusy(true);
    try {
      await send(
        nextDraft({
          poolId: pool.id,
          poolName: pool.name,
          personId: borrower.id,
          personName: borrower.label,
          due,
          key: Crypto.randomUUID(),
        }),
        {
          done: (data) => {
            const r = data as {
              asset?: { asset_tag?: string };
              assignment?: { expected_return?: string | null };
            };
            const tag = r.asset?.asset_tag ?? i18n.t('loans.desk.aDevice');
            return i18n.t('loans.desk.nextDone', {
              tag,
              name: borrower.label,
              due: dayText(r.assignment?.expected_return ?? due),
            });
          },
          refused: (err) => loanRefusalText('loan-next', err, pool.name, borrower.label),
        },
      );
    } finally {
      if (live.current) setNextBusy(false);
    }
  };

  // ---- returning -----------------------------------------------------------------------------------

  const giveBack = async (code: string, known?: DeviceRef) => {
    const device = known ?? scannedDevice(code);
    await send(
      returnDraft({
        code,
        device,
        key: Crypto.randomUUID(),
      }),
      {
        done: (data) => {
          const back = itemOf(data);
          rememberLabel(device.labelCode, back?.asset.asset_tag);
          return returnedText(
            back?.asset.asset_tag ?? sentenceStart(deviceName(device)),
            lateDays(back?.assignment.expected_return),
          );
        },
        refused: (err) => loanRefusalText('return', err, sentenceStart(deviceName(device))),
      },
    );
  };

  // ---- render --------------------------------------------------------------------------------------

  const header = (
    <View style={{ gap: t.space[1] }}>
      <BackLink
        label={i18n.t('common.back')}
        accessibilityLabel={i18n.t('common.back')}
        onPress={onBack}
        testID="desk-back"
      />
      <Text variant="heading" testID="desk-title">
        {poolId ? (pool?.name ?? i18n.t('loans.desk.poolFallback')) : i18n.t('loans.desk.bulk')}
      </Text>
    </View>
  );

  /** The current step's card: outlined in the brand colour, as in the design. */
  const currentStep = {
    borderColor: t.colors.brand.start,
    borderWidth: 1.5,
    gap: t.space[3],
  };

  const resultList =
    results.length > 0 ? (
      <Card>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: t.space[2],
          }}
        >
          <Text variant="title">{i18n.t('loans.desk.session')}</Text>
          <Chip
            label={i18n.t('loans.desk.clear')}
            onPress={() => setResults([])}
            testID="desk-clear"
          />
        </View>
        <View accessibilityLiveRegion="polite" style={{ gap: t.space[2] }}>
          {results.map((r) => (
            <Banner key={r.id} tone={r.tone} testID={`desk-result-${r.tone}`}>
              {r.text}
            </Banner>
          ))}
        </View>
      </Card>
    ) : null;

  const pending = outbox.snapshot.entries.filter(
    (e) => e.kind === 'loan' || e.kind === 'loan-next' || e.kind === 'return',
  );

  return (
    <Screen testID="desk-screen">
      {header}
      <OutboxBanner
        snapshot={outbox.snapshot}
        onRetry={() => void outbox.drain()}
        onView={() => onViewQueue?.()}
      />

      {poolMissing ? (
        <Banner
          tone="warning"
          title={i18n.t('loans.desk.poolMissing.title')}
          testID="desk-pool-missing"
        >
          {i18n.t('loans.desk.poolMissing.body')}
        </Banner>
      ) : null}

      {pool ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          <Badge
            label={i18n.t('loans.pools.available', { count: pool.available_count })}
            tone="success"
          />
          <Badge
            label={i18n.t('loans.pools.onLoan', { count: pool.checked_out_count })}
            tone="info"
          />
          <Badge
            label={i18n.t('loans.pools.overdue', { count: pool.overdue_count })}
            tone={pool.overdue_count > 0 ? 'danger' : 'neutral'}
          />
        </View>
      ) : null}

      {poolId ? (
        <Segmented
          label={i18n.t('loans.desk.mode.label')}
          options={[
            { value: 'lend', label: i18n.t('loans.desk.mode.lend') },
            { value: 'return', label: i18n.t('loans.desk.mode.return') },
          ]}
          value={mode}
          onChange={setMode}
          testID="desk-mode"
        />
      ) : null}

      {mode === 'lend' && pool ? (
        <>
          {!borrower ? (
            <Card style={currentStep}>
              <ScanStrip
                key="borrower"
                step={1}
                label={i18n.t('loans.desk.borrower.label')}
                hint={i18n.t('loans.desk.borrower.hint')}
                manualLabel={i18n.t('loans.desk.borrower.manual')}
                onCode={scanBorrower}
                active={active}
                testID="borrower-strip"
              />
              {borrowerNote ? (
                <Banner tone="warning" testID="borrower-note">
                  {borrowerNote}
                </Banner>
              ) : null}
              {candidates?.map((p) => (
                <ListItem
                  key={p.id}
                  title={p.display_name}
                  subtitle={ltrIsolate(p.email ?? p.employee_ref ?? '') || null}
                  trailing={i18n.t('loans.desk.borrower.choose')}
                  onPress={() => choosePerson(p)}
                  testID={`borrower-candidate-${p.id}`}
                />
              ))}
              <SearchPicker
                label={i18n.t('loans.desk.borrower.search')}
                value={null}
                onChange={(v) => {
                  if (v) setBorrower(v);
                }}
                search={(q) => (api ? searchPeople(api, q) : Promise.reject(new Error('offline')))}
                recent={outbox.recentPeople().map((p) => ({ id: p.id, label: p.label }))}
                placeholder={i18n.t('loans.desk.borrower.searchPlaceholder')}
                testID="borrower-search"
              />
            </Card>
          ) : (
            <>
              <Card style={{ gap: t.space[3] }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <StepNumber n={1} state="done" />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text muted variant="caption">
                      {i18n.t('loans.desk.borrower.step')}
                    </Text>
                    <Text testID="desk-borrower" style={{ ...t.font.semibold, fontSize: 15 }}>
                      {i18n.t('loans.desk.borrower.current', { name: borrower.label })}
                    </Text>
                  </View>
                  <Button
                    label={i18n.t('common.change')}
                    variant="ghost"
                    size="regular"
                    onPress={() => setBorrower(null)}
                    accessibilityHint={i18n.t('loans.desk.borrower.changeHint')}
                    testID="desk-borrower-change"
                  />
                  {onOpenPerson ? (
                    <Button
                      label={i18n.t('licences.title')}
                      variant="ghost"
                      size="regular"
                      onPress={() => onOpenPerson(borrower.id, borrower.label)}
                      accessibilityHint={i18n.t('loans.desk.borrower.licencesHint', {
                        name: borrower.label,
                      })}
                      testID="desk-borrower-licences"
                    />
                  ) : null}
                </View>
                <TextField
                  label={i18n.t('loans.desk.due.label')}
                  hint={i18n.t('loans.desk.due.hint', { count: pool.effective_default_loan_days })}
                  value={due}
                  onChangeText={(v) => {
                    dueTouched.current = true;
                    setDue(v);
                    setDueError('');
                  }}
                  placeholder={i18n.t('loans.desk.due.placeholder')}
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  error={dueError || null}
                  testID="desk-due"
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                  {duePresetChips(pool).map((p) => (
                    <Chip
                      key={p.id}
                      label={p.label}
                      selected={due === p.value}
                      onPress={() => {
                        dueTouched.current = true;
                        setDue(p.value);
                        setDueError('');
                      }}
                      testID={`desk-due-${p.id}`}
                    />
                  ))}
                </View>
                {due ? (
                  <Text muted variant="caption">
                    {i18n.t('loans.desk.due.shown', { date: dayText(due) })}
                  </Text>
                ) : null}
              </Card>
              <Card style={currentStep}>
                <ScanStrip
                  key="devices"
                  step={2}
                  label={i18n.t('loans.desk.lend.label')}
                  hint={i18n.t('loans.desk.lend.hint')}
                  manualLabel={i18n.t('loans.desk.lend.manual')}
                  onCode={lend}
                  active={active}
                  testID="lend-strip"
                />
                <Button
                  label={i18n.t('loans.desk.lend.next')}
                  loading={nextBusy}
                  onPress={() => void lendNext()}
                  accessibilityHint={i18n.t('loans.desk.lend.nextHint')}
                  testID="desk-next"
                />
              </Card>
            </>
          )}
        </>
      ) : null}

      {mode === 'return' ? (
        <Card style={currentStep}>
          <ScanStrip
            key="returns"
            label={i18n.t('loans.desk.return.label')}
            hint={i18n.t('loans.desk.return.hint')}
            manualLabel={i18n.t('loans.desk.lend.manual')}
            onCode={(code) => giveBack(code)}
            active={active}
            testID="return-strip"
          />
        </Card>
      ) : null}

      {resultList}

      {pending.length > 0 ? (
        <Text muted testID="desk-pending">
          {i18n.t('loans.desk.pending', { count: pending.length })}
        </Text>
      ) : null}

      {poolId && loans && loans.length > 0 ? (
        <Card style={{ gap: 0 }}>
          <Text variant="title">{i18n.t('loans.desk.out.title')}</Text>
          {loans.map((loan, i) => {
            const badge = loanBadge(loan);
            return (
              <View
                key={loan.id}
                testID={`loan-${loan.asset_tag}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingVertical: t.space[3],
                  borderBottomColor: t.colors.border,
                  borderBottomWidth: i === loans.length - 1 ? 0 : 1,
                }}
              >
                <View style={{ flex: 1, gap: t.space[1] }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: t.space[2],
                      alignItems: 'center',
                    }}
                  >
                    <Text mono style={{ ...t.font.monoSemibold, fontSize: 14 }}>
                      {loan.asset_tag}
                    </Text>
                    <Badge
                      label={badge.label}
                      tone={badge.tone === 'primary' ? 'info' : badge.tone}
                      testID={`loan-${loan.asset_tag}-badge`}
                    />
                  </View>
                  <Text muted variant="caption">
                    {i18n.t('loans.desk.out.line', {
                      person: loan.person_name ?? i18n.t('loans.desk.out.noPerson'),
                      date: dayText(loan.expected_return),
                      status: badge.line,
                    })}
                  </Text>
                </View>
                <Button
                  label={i18n.t('loans.desk.out.checkIn')}
                  variant="secondary"
                  size="regular"
                  onPress={() =>
                    void giveBack(loan.asset_tag, {
                      id: loan.asset_id,
                      tag: loan.asset_tag,
                      labelCode: null,
                    })
                  }
                  accessibilityHint={i18n.t('loans.desk.out.checkInHint', { tag: loan.asset_tag })}
                  testID={`loan-${loan.asset_tag}-checkin`}
                />
              </View>
            );
          })}
        </Card>
      ) : poolId && loans?.length === 0 ? (
        <Text muted testID="desk-none-out">
          {i18n.t('loans.desk.out.none')}
        </Text>
      ) : null}
    </Screen>
  );
}
