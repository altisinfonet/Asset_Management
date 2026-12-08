'use client';

import {
  Ban,
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Copy,
  Hourglass,
  Pause,
  RotateCw,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useI18n, useT, type TranslationKey } from '@/i18n';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/cn';
import type {
  WebhookDeliveryStatus,
  WebhookEndpoint,
  WebhookEndpointWithSecret,
} from '@/lib/webhooks/api';

/** Plain sentence for an event type (`asset.checked_out`); the type itself for one this version does not know. */
export function eventText(t: (key: TranslationKey) => string, type: string): string {
  const key = `webhooks.events.${type.replace(/\./g, '_')}` as TranslationKey;
  const text = t(key);
  return text === key ? type : text;
}

/** Active, Paused by you or Paused after failures: colour plus an icon and words. */
export function EndpointStatusBadge({
  endpoint,
  wrap = false,
}: {
  endpoint: Pick<WebhookEndpoint, 'status' | 'paused_reason'>;
  /** Let the words wrap (inside a narrow table column). */
  wrap?: boolean;
}) {
  const t = useT();
  const className = wrap ? 'whitespace-normal' : undefined;
  if (endpoint.status === 'active') {
    return (
      <Badge tone="success" icon={CircleCheck} data-testid="webhook-status" className={className}>
        {t('webhooks.endpointStatus.active')}
      </Badge>
    );
  }
  return endpoint.paused_reason === 'failures' ? (
    <Badge tone="danger" icon={TriangleAlert} data-testid="webhook-status" className={className}>
      {t('webhooks.endpointStatus.pausedFailures')}
    </Badge>
  ) : (
    <Badge tone="neutral" icon={Pause} data-testid="webhook-status" className={className}>
      {t('webhooks.endpointStatus.pausedManual')}
    </Badge>
  );
}

const DELIVERY_STYLE: Record<
  WebhookDeliveryStatus,
  { tone: NonNullable<BadgeProps['tone']>; icon: LucideIcon }
> = {
  pending: { tone: 'info', icon: Hourglass },
  retrying: { tone: 'warning', icon: RotateCw },
  succeeded: { tone: 'success', icon: CircleCheck },
  dead: { tone: 'danger', icon: CircleX },
  cancelled: { tone: 'neutral', icon: Ban },
};

export function DeliveryStatusBadge({
  status,
  wrap = false,
}: {
  status: WebhookDeliveryStatus;
  /** Let the words wrap (inside a narrow table column). */
  wrap?: boolean;
}) {
  const t = useT();
  const { tone, icon } = DELIVERY_STYLE[status];
  return (
    <Badge tone={tone} icon={icon} className={wrap ? 'whitespace-normal' : undefined}>
      {t(`webhooks.status.${status}`)}
    </Badge>
  );
}

/** The outcome of the last attempt of an endpoint: a time and Delivered / Failed. */
export function LastDelivery({
  endpoint,
  stacked = false,
}: {
  endpoint: WebhookEndpoint;
  /** The outcome under the time (a narrow table column). */
  stacked?: boolean;
}) {
  const { t, formatDateTime } = useI18n();
  if (!endpoint.last_delivery_at) {
    return <span className="text-muted">{t('webhooks.nothingSent')}</span>;
  }
  const ok = endpoint.last_delivery_status === 'succeeded';
  return (
    <span
      className={
        stacked ? 'flex flex-col items-start gap-1' : 'inline-flex flex-wrap items-center gap-2'
      }
    >
      <span>{formatDateTime(endpoint.last_delivery_at)}</span>
      {endpoint.last_delivery_status ? (
        <Badge tone={ok ? 'success' : 'danger'} icon={ok ? CircleCheck : CircleAlert}>
          {t(ok ? 'webhooks.outcome.succeeded' : 'webhooks.outcome.failed')}
        </Badge>
      ) : null}
    </span>
  );
}

/** A box of code or JSON: it wraps long lines and scrolls inside itself, never the page. */
export function CodeBlock({
  children,
  label,
  className,
  testId,
}: {
  children: string;
  label: string;
  className?: string;
  testId?: string;
}) {
  return (
    <pre
      aria-label={label}
      tabIndex={0}
      data-testid={testId}
      className={cn(
        'max-h-80 max-w-full overflow-auto rounded-md border border-border bg-sunken p-3 font-tag text-sm break-all whitespace-pre-wrap text-text',
        className,
      )}
    >
      {children}
    </pre>
  );
}

/**
 * The signing secret, shown this one time (after create or rotate): a warning, the secret in a box
 * that wraps, Copy, and where the guide explains checking signatures. The secret lives only in the
 * state of the dialog that shows it.
 */
export function SecretOnce({
  endpoint,
  rotated = false,
}: {
  endpoint: WebhookEndpointWithSecret;
  rotated?: boolean;
}) {
  const { t, formatDateTime } = useI18n();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const overlap = endpoint.previous_secret_expires_at;
  return (
    <div className="flex flex-col gap-3" data-testid="webhook-secret-once">
      <Banner tone="warning" title={t('webhooks.secret.warning')}>
        {t('webhooks.secret.explain')}
      </Banner>
      <div className="flex flex-col gap-1.5">
        <span id="webhook-secret-label" className="text-base font-medium text-text">
          {t('webhooks.secret.label')}
        </span>
        <code
          aria-labelledby="webhook-secret-label"
          data-testid="webhook-secret"
          className="rounded-md border border-border bg-sunken px-3 py-2 font-tag text-sm break-all text-text select-all"
        >
          {endpoint.secret}
        </code>
        <div>
          <Button
            onClick={() =>
              void copyText(endpoint.secret).then((ok) => {
                setCopied(ok);
                setCopyFailed(!ok);
                if (ok) toast({ variant: 'success', title: t('webhooks.secret.copiedToast') });
              })
            }
          >
            {copied ? (
              <Check aria-hidden className="size-4" />
            ) : (
              <Copy aria-hidden className="size-4" />
            )}
            {copied ? t('webhooks.secret.copied') : t('webhooks.secret.copy')}
          </Button>
        </div>
        {copyFailed ? (
          <p className="text-sm text-danger-text" role="alert">
            {t('webhooks.secret.copyFailed')}
          </p>
        ) : null}
      </div>
      {rotated ? (
        <p className="text-base text-text" data-testid="webhook-overlap">
          {overlap
            ? t('webhooks.secret.overlapUntil', { time: formatDateTime(overlap) })
            : t('webhooks.secret.overlapNone')}
        </p>
      ) : null}
      <p className="text-sm text-muted">{t('webhooks.secret.guide')}</p>
    </div>
  );
}
