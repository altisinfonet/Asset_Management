'use client';

import { useI18n } from '@/i18n';
import type { AuditEntry } from '@/lib/audit/api';
import { humanise, shortId } from '@/lib/audit/entities';

/** Names of the audit log's people and records, as the table and the drawer show them. */
export function useAuditLabels() {
  const { t } = useI18n();
  return {
    /**
     * Who did it: the user's name; an API key's name with "(API key)" (ED-75); else what kind of actor
     * it was (a deleted user or key has no name).
     */
    actor(entry: Pick<AuditEntry, 'actor_type' | 'actor_name'>): string {
      if (entry.actor_name && entry.actor_type === 'api_key') {
        return t('audit.actor.apiKeyNamed', { name: entry.actor_name });
      }
      if (entry.actor_name) return entry.actor_name;
      switch (entry.actor_type) {
        case 'system':
          return t('audit.actor.system');
        case 'api_key':
          return t('audit.actor.api_key');
        case 'integration':
          return t('audit.actor.integration');
        case 'support':
          return t('audit.actor.support');
        default:
          return t('audit.actor.deleted');
      }
    },
    /** The record: its kind and its name, or a short id when it has none (or is gone). */
    record(entry: Pick<AuditEntry, 'entity_type' | 'entity_id' | 'entity_name'>): string {
      const kind = humanise(entry.entity_type);
      if (entry.entity_name) return `${kind}: ${entry.entity_name}`;
      return entry.entity_id ? `${kind} ${shortId(entry.entity_id)}` : kind;
    },
  };
}
