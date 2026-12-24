'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { receiptView, type ReceiptConfirmation } from '@/lib/custody/receipt';
import { receiptApi, receiptKeys } from '@/lib/custody/receipt-api';
import { uiErrorText } from '@/lib/error-text';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';

/** The receiver's confirmation of the current hand-over, under "Where and who" (V1.1-6). */
export function ReceiptStatus({ assignmentId }: { assignmentId: string }) {
  const { t, formatDate, formatDateTime } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const reasonId = useId();
  const [busy, setBusy] = useState<'send' | 'sort' | null>(null);
  const detail = useQuery({
    queryKey: receiptKeys.detail(assignmentId),
    queryFn: () => receiptApi.detail(assignmentId),
    retry: false,
  });
  const data = detail.data;
  if (!data) {
    return detail.error ? (
      <p className="text-base text-muted">{t('custody.receipt.loadFailed')}</p>
    ) : null;
  }
  const view = receiptView(data);
  const receiver = data.person_name ?? data.typed_name ?? '';

  const sentence = (d: ReceiptConfirmation): string => {
    const at = d.answered_at ? formatDateTime(d.answered_at) : '';
    switch (view) {
      case 'confirmed':
        return d.via === 'email'
          ? t('custody.receipt.confirmedByEmail', { date: at })
          : t('custody.receipt.confirmedOnScreen', {
              name: d.typed_name ?? receiver,
              staff: d.staff_user?.name ?? '',
              date: at,
            });
      case 'reported':
        return d.comment
          ? t('custody.receipt.reportedWith', { name: receiver, words: d.comment })
          : t('custody.receipt.reported', { name: receiver });
      case 'sorted':
        return t('custody.receipt.sortedBy', {
          user: d.sorted_by?.name ?? '',
          date: formatDate(d.sorted_at!),
        });
      default:
        if (d.link_sent_at) {
          return t('custody.receipt.waitingSent', { date: formatDate(d.link_sent_at) });
        }
        // an address, but no mail yet (a hand-over that an undo brought back)
        return d.can_send_link
          ? t('custody.receipt.waitingNotSent')
          : t('custody.receipt.waitingNoEmail');
    }
  };

  const act = async (kind: 'send' | 'sort') => {
    setBusy(kind);
    const key = { idempotencyKey: createKeyKeeper().keyFor({ assignmentId, kind }) };
    try {
      if (kind === 'send') await receiptApi.sendLink(assignmentId, key);
      else await receiptApi.markSorted(assignmentId, key);
      toast({
        variant: 'success',
        title: t(kind === 'send' ? 'custody.receipt.linkSent' : 'custody.receipt.markedSorted'),
      });
    } catch (err) {
      const ui = getApi().toUiError(err);
      // a rate limit's `detail` is the API's English: the translated sentence instead
      const title = ui.kind === 'rate_limited' ? t(ui.messageKey) : uiErrorText(t, ui);
      toast({ variant: 'danger', title });
    } finally {
      await Promise.all(
        [receiptKeys.all[0], 'asset-history'].map((name) =>
          client.invalidateQueries({ queryKey: [name] }),
        ),
      );
      setBusy(null);
    }
  };

  const open = view === 'waiting' || view === 'reported';
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3" data-testid="receipt-status">
      <p
        className={cn(
          'text-base wrap-anywhere',
          view === 'reported' ? 'font-medium text-danger-text' : 'text-text',
        )}
      >
        {sentence(data)}
      </p>
      {view === 'confirmed' && data.comment ? (
        <p className="text-base wrap-anywhere text-muted">
          {t('custody.receipt.earlierReport', { comment: data.comment })}
        </p>
      ) : null}
      {open && can('asset:checkout') ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" asChild>
              <Link href={routes.handOver(assignmentId)}>{t('custody.receipt.confirmHere')}</Link>
            </Button>
            <Button
              size="sm"
              loading={busy === 'send'}
              disabled={!data.can_send_link}
              aria-describedby={data.can_send_link ? undefined : reasonId}
              onClick={() => void act('send')}
            >
              {t('custody.receipt.sendAgain')}
            </Button>
            {view === 'reported' ? (
              <Button size="sm" loading={busy === 'sort'} onClick={() => void act('sort')}>
                {t('custody.receipt.markSorted')}
              </Button>
            ) : null}
          </div>
          {data.can_send_link ? null : (
            <p id={reasonId} className="text-sm text-muted">
              {t('custody.receipt.noEmailReason', { name: receiver })}
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
