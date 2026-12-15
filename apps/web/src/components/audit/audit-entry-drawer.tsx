'use client';

import { EyeOff, Filter } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { SupportActorBadge } from '@/components/support/support-actor-badge';
import { useI18n } from '@/i18n';
import type { AuditEntry } from '@/lib/audit/api';
import { detailRows, diffRows, type DiffValue } from '@/lib/audit/diff';
import { entityHref, humanise } from '@/lib/audit/entities';
import { useAuditLabels } from './audit-labels';

/** One side of a change: the value, "Hidden" for a secret, nothing when the side has no value. */
function Value({ value }: { value: DiffValue }) {
  const { t } = useI18n();
  if (value.kind === 'hidden') {
    return (
      <Badge tone="warning" icon={EyeOff} data-testid="audit-hidden">
        {t('audit.drawer.hidden')}
      </Badge>
    );
  }
  if (value.kind === 'none') return null;
  if (value.text === '') return <span className="text-muted">{t('audit.drawer.empty')}</span>;
  return <span className="break-words whitespace-pre-wrap">{value.text}</span>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-base break-words">{children}</dd>
    </div>
  );
}

/**
 * The details of one audit entry (M5-AUD-01): when, who, the action, the record (a link while it
 * still exists), where it came from, and the changes field by field with secrets shown as "Hidden"
 * (the API redacts them already; the screen never prints a value under a secret's name either).
 */
export function AuditEntryDrawer({
  entry,
  onClose,
  onShowRecord,
}: {
  entry: AuditEntry | null;
  onClose: () => void;
  onShowRecord: (entry: AuditEntry) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const labels = useAuditLabels();
  const rows = entry ? diffRows(entry.diff) : [];
  const details = entry ? detailRows(entry.diff) : [];
  const href =
    entry && entry.entity_name ? entityHref(entry.entity_type, entry.entity_id ?? null) : null;
  const hasHidden =
    rows.some((r) => r.before.kind === 'hidden' || r.after.kind === 'hidden') ||
    details.some((d) => d.value.kind === 'hidden');

  return (
    <Drawer open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent aria-describedby={undefined} data-testid="audit-drawer">
        {entry ? (
          <>
            <DrawerHeader>
              <DrawerTitle>{humanise(entry.action)}</DrawerTitle>
              <DrawerDescription className="font-mono">{entry.action}</DrawerDescription>
            </DrawerHeader>
            <DrawerBody className="flex flex-col gap-5">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Fact label={t('audit.drawer.when')}>{formatDateTime(entry.at)}</Fact>
                <Fact label={t('audit.drawer.who')}>
                  {labels.actor(entry)} <SupportActorBadge actorType={entry.actor_type} />
                </Fact>
                <Fact label={t('audit.drawer.record')}>
                  {href ? (
                    <Link
                      href={href}
                      className="rounded-sm text-primary-text underline underline-offset-2"
                      data-testid="audit-record-link"
                    >
                      {labels.record(entry)}
                    </Link>
                  ) : (
                    <>
                      {labels.record(entry)}
                      {entry.entity_id && !entry.entity_name ? (
                        <span className="block text-sm text-muted">{t('audit.gone')}</span>
                      ) : null}
                    </>
                  )}
                </Fact>
                <Fact label={t('audit.drawer.ip')}>{entry.ip ?? '-'}</Fact>
                <Fact label={t('audit.drawer.requestId')}>
                  <span className="font-mono text-sm">{entry.request_id ?? '-'}</span>
                </Fact>
                <Fact label={t('audit.drawer.userAgent')}>
                  <span className="text-sm">{entry.user_agent ?? '-'}</span>
                </Fact>
              </dl>

              <section aria-labelledby="audit-changes" className="flex flex-col gap-2">
                <h3 id="audit-changes" className="text-base font-semibold">
                  {t('audit.drawer.changes')}
                </h3>
                {rows.length === 0 ? (
                  <p className="text-base text-muted">{t('audit.drawer.noChanges')}</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full table-fixed text-sm" data-testid="audit-diff">
                      <thead>
                        <tr className="border-b border-border bg-sunken text-start text-muted">
                          <th scope="col" className="w-1/4 px-2 py-1.5 font-semibold">
                            {t('audit.drawer.field')}
                          </th>
                          <th scope="col" className="px-2 py-1.5 font-semibold">
                            {t('audit.drawer.before')}
                          </th>
                          <th scope="col" className="px-2 py-1.5 font-semibold">
                            {t('audit.drawer.after')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.field} className="border-b border-border last:border-b-0">
                            <th
                              scope="row"
                              className="px-2 py-1.5 text-start align-top font-mono font-normal break-words"
                            >
                              {row.field}
                            </th>
                            <td className="bg-danger-subtle/40 px-2 py-1.5 align-top">
                              <Value value={row.before} />
                            </td>
                            <td className="bg-success-subtle/40 px-2 py-1.5 align-top">
                              <Value value={row.after} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {details.length > 0 ? (
                <section aria-labelledby="audit-details" className="flex flex-col gap-2">
                  <h3 id="audit-details" className="text-base font-semibold">
                    {t('audit.drawer.details')}
                  </h3>
                  <dl className="flex flex-col gap-2" data-testid="audit-details">
                    {details.map((d) => (
                      <div key={d.field} className="grid grid-cols-[minmax(0,1fr)_2fr] gap-2">
                        <dt className="font-mono text-sm break-words text-muted">{d.field}</dt>
                        <dd className="text-sm">
                          <Value value={d.value} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}

              {hasHidden ? (
                <p className="text-sm text-muted">{t('audit.drawer.hiddenHelp')}</p>
              ) : null}
            </DrawerBody>
            {entry.entity_id ? (
              <DrawerFooter>
                <Button onClick={() => onShowRecord(entry)}>
                  <Filter aria-hidden className="size-4" />
                  {t('audit.drawer.showRecord')}
                </Button>
              </DrawerFooter>
            ) : null}
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
