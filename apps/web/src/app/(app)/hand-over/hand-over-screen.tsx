'use client';

import { useSearchParams } from 'next/navigation';
import { HandOverForm } from '@/components/custody/hand-over-form';
import { Banner } from '@/components/ui/banner';
import { useI18n } from '@/i18n';

/** `/hand-over?assignment=<id>` (V1.1-6): the receiver confirms on the staff member's screen. */
export function HandOverScreen() {
  const { t } = useI18n();
  const assignmentId = useSearchParams().get('assignment');
  return (
    <div className="mx-auto w-full max-w-lg">
      {assignmentId ? (
        <HandOverForm key={assignmentId} assignmentId={assignmentId} />
      ) : (
        <Banner tone="info">{t('custody.handOver.missing')}</Banner>
      )}
    </div>
  );
}
