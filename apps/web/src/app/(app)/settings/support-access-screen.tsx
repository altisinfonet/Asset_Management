'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, ShieldOff, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { SectionHeader } from '@/components/registry/section-header';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import {
  SUPPORT_ACCESS_PERMISSION,
  SUPPORT_DURATIONS,
  SUPPORT_LEVELS,
  supportAccessApi,
  type SupportDuration,
  type SupportGrant,
  type SupportLevel,
  type SupportSessionSummary,
} from '@/lib/support/api';

export const SUPPORT_ACCESS_KEY = ['support-access'] as const;

const GRANT_TONE: Record<SupportGrant['status'], NonNullable<BadgeProps['tone']>> = {
  active: 'success',
  revoked: 'neutral',
  replaced: 'neutral',
  expired: 'neutral',
};

const SESSION_TONE: Record<SupportSessionSummary['status'], NonNullable<BadgeProps['tone']>> = {
  active: 'warning',
  ended: 'neutral',
  expired: 'neutral',
};

/**
 * Settings > Support access (M6-TOPS-04, ED-82): the organisation's consent for the support console.
 * An Administrator grants access for 1 hour, 24 hours (default) or 7 days, read-only (default) or with
 * changes allowed (an explicit choice), with an optional note; revokes it at any time; and sees every
 * earlier grant and every support session with what it did (from the audit log). Organisation-wide
 * Administrators only (`organisation:manage`).
 */
export function SupportAccessScreen() {
  const { t, formatDateTime } = useI18n();
  const { can } = useAuth();
  const allowed = can(SUPPORT_ACCESS_PERMISSION);
  const access = useQuery({
    queryKey: SUPPORT_ACCESS_KEY,
    queryFn: () => supportAccessApi.get(),
    enabled: allowed,
    retry: false,
  });
  const [revoking, setRevoking] = useState(false);
  const active = access.data?.active ?? null;

  return (
    <div className="@container flex max-w-6xl flex-col gap-4">
      <SectionHeader
        title={t('support.access.title')}
        description={t('support.access.description')}
        section="support-access"
      />

      {/* wide screens: the explanation on the right of the status and the form; narrow: above them */}
      <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <section
          aria-labelledby="support-can"
          className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1"
        >
          <h3 id="support-can" className="text-base font-semibold text-text">
            {t('support.access.canTitle')}
          </h3>
          <p className="text-sm text-text">{t('support.access.can')}</p>
          <p className="text-sm text-text">{t('support.access.never')}</p>
          <p className="text-sm text-muted">{t('support.access.notified')}</p>
        </section>

        {access.isLoading ? (
          <div role="status" className="flex flex-col gap-2 @4xl:col-start-1 @4xl:row-start-1">
            <Skeleton className="h-24 w-full" />
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : access.isError ? (
          <div className="@4xl:col-start-1 @4xl:row-start-1">
            <Banner
              tone="danger"
              action={<Button onClick={() => void access.refetch()}>{t('common.retry')}</Button>}
            >
              {t('support.access.loadFailed')}
            </Banner>
          </div>
        ) : access.data ? (
          <div className="flex min-w-0 flex-col gap-4 @4xl:col-start-1 @4xl:row-start-1">
            <div aria-live="polite">
              {active ? (
                <ActiveGrant grant={active} onRevoke={() => setRevoking(true)} />
              ) : (
                <Banner tone="info">{t('support.access.off')}</Banner>
              )}
            </div>
            <GrantForm replacing={!!active} />
          </div>
        ) : null}
      </div>

      {access.data ? (
        <>
          <SessionsSection sessions={access.data.sessions} />
          <GrantsSection grants={access.data.grants} />
        </>
      ) : null}

      <RevokeDialog
        open={revoking}
        onClose={() => setRevoking(false)}
        until={active ? formatDateTime(active.expires_at) : ''}
      />
    </div>
  );
}

function ActiveGrant({ grant, onRevoke }: { grant: SupportGrant; onRevoke: () => void }) {
  const { t, formatDateTime } = useI18n();
  return (
    <section
      aria-labelledby="support-active"
      data-testid="support-active-grant"
      className="flex flex-col gap-2 rounded-lg border border-warning bg-warning-subtle p-4 text-warning-text"
    >
      <h3 id="support-active" className="flex items-center gap-2 text-base font-semibold">
        <LifeBuoy aria-hidden className="size-5 shrink-0" />
        {t('support.access.activeTitle', { time: formatDateTime(grant.expires_at) })}
      </h3>
      <p className="text-base">{t(`support.access.activeLevel.${grant.level}`)}</p>
      {grant.note ? (
        <p className="text-base">{t('support.access.activeNote', { note: grant.note })}</p>
      ) : null}
      <p className="text-sm">
        {t('support.access.grantedBy', {
          name: grant.granted_by?.display_name ?? t('support.access.unknownPerson'),
          time: formatDateTime(grant.granted_at),
        })}
      </p>
      <div>
        <Button variant="danger" onClick={onRevoke}>
          <ShieldOff aria-hidden className="size-4" />
          {t('support.access.revoke')}
        </Button>
      </div>
    </section>
  );
}

function GrantForm({ replacing }: { replacing: boolean }) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [duration, setDuration] = useState<SupportDuration>('24h');
  const [level, setLevel] = useState<SupportLevel>('read_only');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const text = note.trim();
      const grant = await supportAccessApi.grant({
        duration,
        level,
        ...(text ? { note: text } : {}),
      });
      toast({
        variant: 'success',
        title: t('support.access.granted', { time: formatDateTime(grant.expires_at) }),
      });
      setNote('');
      setLevel('read_only');
      setDuration('24h');
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: SUPPORT_ACCESS_KEY });
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-labelledby="support-grant-title"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <div>
        <h3 id="support-grant-title" className="text-base font-semibold text-text">
          {replacing ? t('support.access.replaceTitle') : t('support.access.grantTitle')}
        </h3>
        {replacing ? (
          <p className="mt-1 text-sm text-muted">{t('support.access.replaceHint')}</p>
        ) : null}
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium text-text">
          {t('support.access.duration')}
        </legend>
        <div className="flex flex-wrap gap-4">
          {SUPPORT_DURATIONS.map((value) => (
            <label
              key={value}
              className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-base"
            >
              <input
                type="radio"
                name="support-duration"
                value={value}
                checked={duration === value}
                onChange={() => setDuration(value)}
                className="size-4 accent-primary"
              />
              {t(`support.access.durations.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium text-text">
          {t('support.access.level')}
        </legend>
        {SUPPORT_LEVELS.map((value) => (
          <label
            key={value}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-md border p-3',
              level === value ? 'border-primary bg-primary-subtle' : 'border-border',
            )}
          >
            <input
              type="radio"
              name="support-level"
              value={value}
              checked={level === value}
              onChange={() => setLevel(value)}
              className="mt-1 size-4 shrink-0 accent-primary"
            />
            <span className="flex flex-col">
              <span className="text-base font-semibold text-text">
                {t(`support.access.levels.${value}`)}
              </span>
              <span className="text-sm text-muted">{t(`support.access.levelHints.${value}`)}</span>
            </span>
          </label>
        ))}
        {level === 'allow_changes' ? (
          <p
            className="flex items-start gap-2 text-sm text-warning-text"
            data-testid="support-allow-changes-warning"
          >
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t('support.access.allowChangesWarning')}
          </p>
        ) : null}
      </fieldset>
      <Field label={t('support.access.note')} hint={t('support.access.noteHint')}>
        {(control) => (
          <Textarea
            name="note"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            {...control}
          />
        )}
      </Field>
      <FormError
        message={error ? `${t('support.access.failed')} ${uiErrorText(t, error)}` : null}
        requestId={error?.requestId}
      />
      <div>
        <Button type="submit" variant="primary" loading={busy}>
          {replacing ? t('support.access.replace') : t('support.access.grant')}
        </Button>
      </div>
    </form>
  );
}

function RevokeDialog({
  open,
  onClose,
  until,
}: {
  open: boolean;
  onClose: () => void;
  until: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  const close = () => {
    setError(null);
    setBusy(false);
    onClose();
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await supportAccessApi.revoke();
      toast({ variant: 'success', title: t('support.access.revoked') });
      close();
    } catch (err) {
      setBusy(false);
      setError(getApi().toUiError(err));
    } finally {
      void client.invalidateQueries({ queryKey: SUPPORT_ACCESS_KEY });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('support.access.revokeTitle')}</DialogTitle>
          <DialogDescription>
            {t('support.access.revokeDescription')}
            {until ? ` ${t('support.access.activeTitle', { time: until })}.` : null}
          </DialogDescription>
        </DialogHeader>
        <FormError message={error ? uiErrorText(t, error) : null} requestId={error?.requestId} />
        <DialogFooter>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={() => void confirm()}>
            {t('support.access.revoke')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SessionsSection({ sessions }: { sessions: readonly SupportSessionSummary[] }) {
  const { t, formatDateTime } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-labelledby="support-sessions" className="mt-2 flex flex-col gap-3">
      <h3 id="support-sessions" className="text-base font-semibold text-text">
        {t('support.access.sessionsTitle')}
      </h3>
      {sessions.length === 0 ? (
        <p className="text-base text-muted">{t('support.access.sessionsEmpty')}</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('support.access.sessionsTable')}>
          {sessions.map((session) => {
            const started = formatDateTime(session.started_at);
            const shown = open === session.id;
            return (
              <li
                key={session.id}
                className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3"
                data-testid={`support-session-${session.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-text">
                      {session.operator_name}
                      <Badge tone={SESSION_TONE[session.status]}>
                        {t(`support.access.sessionStatus.${session.status}`)}
                      </Badge>
                      <Badge tone={session.level === 'allow_changes' ? 'warning' : 'info'}>
                        {t(`support.access.levelShort.${session.level}`)}
                      </Badge>
                    </span>
                    <span className="text-sm break-words text-text">{session.reason}</span>
                    <span className="text-sm text-muted">
                      {t('support.access.columns.started')}: {started} ·{' '}
                      {t('support.access.columns.ends')}:{' '}
                      {formatDateTime(session.ended_at ?? session.expires_at)}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    aria-expanded={shown}
                    aria-label={
                      shown
                        ? t('support.access.hideActivity')
                        : t('support.access.showActivityNamed', {
                            name: session.operator_name,
                            time: started,
                          })
                    }
                    onClick={() => setOpen(shown ? null : session.id)}
                  >
                    {shown ? t('support.access.hideActivity') : t('support.access.showActivity')}
                  </Button>
                </div>
                {shown ? <SessionActivity session={session} /> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SessionActivity({ session }: { session: SupportSessionSummary }) {
  const { t, formatDateTime } = useI18n();
  const activity = useInfiniteQuery({
    queryKey: ['support-activity', session.id],
    queryFn: ({ pageParam }) =>
      supportAccessApi.activity(session.id, {
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    retry: false,
  });
  const rows = activity.data?.pages.flatMap((page) => page.data) ?? [];
  if (activity.isLoading) {
    return (
      <div role="status">
        <Skeleton className="h-16 w-full" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (activity.isError) return <Banner tone="danger">{t('support.access.activityFailed')}</Banner>;
  if (rows.length === 0) {
    return <p className="text-sm text-muted">{t('support.access.activityEmpty')}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[40rem] text-start text-sm">
          <caption className="sr-only">
            {t('support.access.activityTitle', { name: session.operator_name })}
          </caption>
          <thead>
            <tr className="border-b border-border text-muted">
              <th scope="col" className="px-3 py-1.5 text-start font-medium">
                {t('support.access.activityColumns.when')}
              </th>
              <th scope="col" className="px-3 py-1.5 text-start font-medium">
                {t('support.access.activityColumns.what')}
              </th>
              <th scope="col" className="px-3 py-1.5 text-start font-medium">
                {t('support.access.activityColumns.request')}
              </th>
              <th scope="col" className="px-3 py-1.5 text-start font-medium">
                {t('support.access.activityColumns.answer')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border last:border-b-0">
                <td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(row.at)}</td>
                <td className="px-3 py-1.5">{row.action}</td>
                <td className="px-3 py-1.5 font-tag break-all">
                  {row.method && row.path ? `${row.method} ${row.path}` : '—'}
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap">
                  {row.refused ? (
                    <Badge tone="danger">
                      {t('support.access.refused', { code: row.refused })}
                    </Badge>
                  ) : (
                    (row.status ?? '—')
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {activity.hasNextPage ? (
        <div>
          <Button
            size="sm"
            loading={activity.isFetchingNextPage}
            onClick={() => void activity.fetchNextPage()}
          >
            {t('support.access.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function GrantsSection({ grants }: { grants: readonly SupportGrant[] }) {
  const { t, formatDateTime } = useI18n();
  return (
    <section aria-labelledby="support-grants" className="mt-2 flex flex-col gap-3">
      <h3 id="support-grants" className="text-base font-semibold text-text">
        {t('support.access.grantsTitle')}
      </h3>
      {grants.length === 0 ? (
        <p className="text-base text-muted">{t('support.access.grantsEmpty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[36rem] text-start text-sm">
            <caption className="sr-only">{t('support.access.grantsTable')}</caption>
            <thead>
              <tr className="border-b border-border text-sm text-muted">
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t('support.access.columns.granted')}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t('support.access.columns.status')}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t('support.access.columns.access')}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t('support.access.columns.ends')}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t('support.access.columns.note')}
                </th>
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => (
                <tr
                  key={grant.id}
                  className="border-b border-border align-top last:border-b-0"
                  data-testid={`support-grant-${grant.id}`}
                >
                  <th scope="row" className="px-4 py-2 text-start font-normal whitespace-nowrap">
                    {formatDateTime(grant.granted_at)}
                    <span className="block text-muted">
                      {grant.granted_by?.display_name ?? t('support.access.unknownPerson')}
                    </span>
                  </th>
                  <td className="px-4 py-2">
                    <Badge tone={GRANT_TONE[grant.status]}>
                      {t(`support.access.grantStatus.${grant.status}`)}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {t(`support.access.levelShort.${grant.level}`)}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {formatDateTime(grant.ended_at ?? grant.expires_at)}
                  </td>
                  <td className="min-w-[10rem] px-4 py-2 break-words">{grant.note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
