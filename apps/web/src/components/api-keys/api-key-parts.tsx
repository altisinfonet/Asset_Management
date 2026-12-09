'use client';

import { Ban, Check, CircleCheck, Clock, Copy, PowerOff } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { ChoiceArea } from '@/components/ui/choice-area';
import { useToast } from '@/components/ui/toast';
import { type TranslationKey, useI18n, useT } from '@/i18n';
import type { ApiKey, ApiKeyCreated } from '@/lib/api-keys/api';
import {
  permissionArea,
  permissionLabelKey,
  type PermissionArea,
} from '@/lib/api-keys/permissions';
import { copyText } from '@/lib/clipboard';

/** A permission's plain label (`asset:checkout` -> "Check out"), or the permission itself. */
export function usePermissionLabel(): (permission: string) => string {
  const t = useT();
  return (permission) => {
    const label = t(permissionLabelKey(permission) as TranslationKey);
    return label === permissionLabelKey(permission) ? permission : label;
  };
}

/** Active / Expired / Revoked / Disabled. */
export function ApiKeyStatusBadge({ apiKey, wrap = false }: { apiKey: ApiKey; wrap?: boolean }) {
  const t = useT();
  const className = wrap ? 'whitespace-normal' : undefined;
  const label = t(`apiKeys.status.${apiKey.status}`);
  switch (apiKey.status) {
    case 'active':
      return (
        <Badge tone="success" icon={CircleCheck} data-testid="api-key-status" className={className}>
          {label}
        </Badge>
      );
    case 'expired':
      return (
        <Badge tone="warning" icon={Clock} data-testid="api-key-status" className={className}>
          {label}
        </Badge>
      );
    case 'disabled':
      return (
        <Badge tone="danger" icon={PowerOff} data-testid="api-key-status" className={className}>
          {label}
        </Badge>
      );
    default:
      return (
        <Badge tone="neutral" icon={Ban} data-testid="api-key-status" className={className}>
          {label}
        </Badge>
      );
  }
}

/** "3 permissions" and the areas they belong to ("Assets, People and users"). */
export function ScopeSummary({ apiKey }: { apiKey: ApiKey }) {
  const t = useT();
  const areas = [
    ...new Set(apiKey.scopes.map(permissionArea).filter((a): a is PermissionArea => a !== null)),
  ];
  const label = usePermissionLabel();
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span title={apiKey.scopes.map(label).join(', ')}>
        {t('apiKeys.permissionCount', { count: apiKey.scopes.length })}
      </span>
      {areas.length > 0 ? (
        <span className="text-xs wrap-anywhere text-muted">
          {areas.map((a) => t(`apiKeys.areas.${a}`)).join(', ')}
        </span>
      ) : null}
    </span>
  );
}

/** The warning under a key whose owner lost some of its permissions, or is no longer active. */
export function KeyWarning({ apiKey }: { apiKey: ApiKey }) {
  const t = useT();
  const label = usePermissionLabel();
  if (apiKey.status === 'disabled') {
    return <span className="text-xs text-danger-text">{t('apiKeys.disabledHint')}</span>;
  }
  if (apiKey.status !== 'active' || apiKey.missing_scopes.length === 0) return null;
  return (
    <span className="text-xs text-warning-text" data-testid="api-key-limited">
      {t('apiKeys.limited', { permissions: apiKey.missing_scopes.map(label).join(', ') })}
    </span>
  );
}

/** Last use: the time and the address, or "Never used". */
export function LastUsed({ apiKey }: { apiKey: ApiKey }) {
  const { t, formatDateTime } = useI18n();
  if (!apiKey.last_used_at) return <span className="text-muted">{t('apiKeys.neverUsed')}</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <span>{formatDateTime(apiKey.last_used_at)}</span>
      {apiKey.last_used_ip ? (
        <span className="text-xs break-all text-muted">
          {t('apiKeys.usedFrom', { ip: apiKey.last_used_ip })}
        </span>
      ) : null}
    </span>
  );
}

/** The new key, shown ONCE: a warning, the key with Copy, and a one-line example. */
export function KeySecretOnce({ created }: { created: ApiKeyCreated }) {
  const t = useT();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const example = `curl -H "Authorization: Bearer ${created.secret}" ${origin}/v1/assets`;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="api-key-secret-once">
      <Banner tone="warning" title={t('apiKeys.secret.warning')}>
        {t('apiKeys.secret.explain')}
      </Banner>
      <div className="flex flex-col gap-1.5">
        <span id="api-key-secret-label" className="text-base font-medium text-text">
          {t('apiKeys.secret.label')}
        </span>
        <code
          aria-labelledby="api-key-secret-label"
          data-testid="api-key-secret"
          className="rounded-md border border-border bg-sunken px-3 py-2 font-tag text-sm break-all text-text select-all"
        >
          {created.secret}
        </code>
        <div>
          <Button
            onClick={() =>
              void copyText(created.secret).then((ok) => {
                setCopied(ok);
                setCopyFailed(!ok);
                if (ok) toast({ variant: 'success', title: t('apiKeys.secret.copiedToast') });
              })
            }
          >
            {copied ? (
              <Check aria-hidden className="size-4" />
            ) : (
              <Copy aria-hidden className="size-4" />
            )}
            {copied ? t('apiKeys.secret.copied') : t('apiKeys.secret.copy')}
          </Button>
        </div>
        {copyFailed ? (
          <p className="text-sm text-danger-text" role="alert">
            {t('apiKeys.secret.copyFailed')}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-sm text-muted">{t('apiKeys.secret.example')}</span>
        <code
          data-testid="api-key-example"
          className="rounded-md border border-border bg-sunken px-3 py-2 font-tag text-xs break-all text-text"
        >
          {example}
        </code>
      </div>
    </div>
  );
}

/**
 * One area of the permission picker: the shared `ChoiceArea` with the area's name and the permissions'
 * plain labels; each permission's code is its tooltip, and shows under it when `showCodes`.
 */
export function PermissionAreaRow({
  area,
  permissions,
  chosen,
  expanded,
  showCodes,
  onExpandedChange,
  onToggle,
}: {
  area: PermissionArea;
  permissions: readonly string[];
  chosen: ReadonlySet<string>;
  expanded: boolean;
  showCodes: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onToggle: (permissions: readonly string[], on: boolean) => void;
}) {
  const t = useT();
  const label = usePermissionLabel();
  const areaName = t(`apiKeys.areas.${area}`);
  return (
    <ChoiceArea
      data-testid={`api-key-area-${area}`}
      name={areaName}
      options={permissions.map((p) => ({ value: p, label: label(p), code: p }))}
      chosen={chosen}
      expanded={expanded}
      showCodes={showCodes}
      selectAllLabel={t('apiKeys.form.selectArea', { area: areaName })}
      noneLabel={t('apiKeys.form.areaNone')}
      countLabel={(n, total) => t('apiKeys.form.areaCount', { chosen: n, total })}
      onExpandedChange={onExpandedChange}
      onToggle={onToggle}
    />
  );
}
