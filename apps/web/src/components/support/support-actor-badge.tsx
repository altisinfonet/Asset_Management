'use client';

import { LifeBuoy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/i18n';

/**
 * "Support" next to the name of an audit log or history entry made by a support session of the Asset
 * Tracker team (`actor_type: support`, ED-82); nothing for any other actor.
 */
export function SupportActorBadge({ actorType }: { actorType: string }) {
  const t = useT();
  if (actorType !== 'support') return null;
  return (
    <Badge tone="warning" icon={LifeBuoy} data-testid="support-actor-badge">
      {t('support.badge')}
    </Badge>
  );
}
