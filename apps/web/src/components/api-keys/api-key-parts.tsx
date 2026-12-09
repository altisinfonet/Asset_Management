'use client';

import { Ban, Check, ChevronRight, CircleCheck, Clock, Copy, PowerOff } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/components/ui/toast';
import { type TranslationKey, useI18n, useT } from '@/i18n';
import type { ApiKey, ApiKeyCreated } from '@/lib/api-keys/api';
import {
  permissionArea,
  permissionLabelKey,
  type PermissionArea,
} from '@/lib/api-keys/permissions';
import { cn } from '@/lib/cn';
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
 * One area of the permission picker: a tri-state checkbox for the whole area ("All of Locations"), the
 * area name, a muted "2 of 6" / "None" summary and a chevron. The name button opens and closes the list
 * of the area's permissions (a disclosure: `aria-expanded`, `aria-controls`); the checkbox sits beside
 * it, not inside it. A permission's code is its tooltip, and shows under the label when `showCodes`.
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
  const panelId = useId();
  const areaName = t(`apiKeys.areas.${area}`);
  const count = permissions.filter((p) => chosen.has(p)).length;
  const state = count === 0 ? false : count === permissions.length ? true : 'indeterminate';
  return (
    <li data-testid={`api-key-area-${area}`} className="min-w-0">
      <div className="flex min-h-9 items-center gap-1 pr-2 pl-3">
        <Checkbox
          checked={state}
          onCheckedChange={(v) => onToggle(permissions, v === true)}
          aria-label={t('apiKeys.form.selectArea', { area: areaName })}
        />
        <h3 className="min-w-0 flex-1 text-base font-medium text-text">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => onExpandedChange(!expanded)}
            className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-sm py-1 pl-1 text-left"
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{areaName}</span>
            <span className={cn('shrink-0 text-sm', count === 0 ? 'text-muted' : 'text-text')}>
              {count === 0
                ? t('apiKeys.form.areaNone')
                : t('apiKeys.form.areaCount', { chosen: count, total: permissions.length })}
            </span>
            <ChevronRight
              aria-hidden
              className={cn(
                'size-4 shrink-0 text-muted motion-safe:transition-transform',
                expanded && 'rotate-90',
              )}
            />
          </button>
        </h3>
      </div>
      <ul id={panelId} hidden={!expanded} className="flex flex-col gap-1.5 pt-0.5 pr-3 pb-3 pl-11">
        {permissions.map((p) => (
          <li key={p}>
            <Checkbox
              checked={chosen.has(p)}
              onCheckedChange={(v) => onToggle([p], v === true)}
              labelClassName="items-start"
              className="mt-1"
              label={
                <span title={p} className="flex min-w-0 flex-col">
                  <span>{label(p)}</span>
                  {showCodes ? (
                    <span className="font-tag text-xs break-all text-muted">{p}</span>
                  ) : null}
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </li>
  );
}
