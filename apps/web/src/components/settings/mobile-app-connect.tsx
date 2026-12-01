'use client';

import { buildSetupLink, normalizeServerUrl } from '@assettracker/schemas';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Banner } from '@/components/ui/banner';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';

const QR_SIZE = 224;

/**
 * Settings > Organisation > Connect the mobile app (M3-MOB-03, ED-44): a setup QR the Expo app scans on
 * its first screen. It holds `assettracker://setup?server=<address>&tenant=<slug>`: the server address
 * the phones use and, optionally, the organisation to preselect. No secret (no token, no password), so
 * anybody who can see this page may show it. The address starts as this page's own origin (where the
 * web app and `/v1` are served together in production) and can be changed, for example to a LAN
 * address in development.
 */
export function MobileAppConnect({
  slug,
  defaultServer,
}: {
  slug: string | undefined;
  /** Starting address; this page's origin when omitted (read after mount: the page is a static export). */
  defaultServer?: string;
}) {
  const { t } = useI18n();
  const [server, setServer] = useState(defaultServer ?? '');

  useEffect(() => {
    if (defaultServer !== undefined) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the origin exists only in the browser
    setServer((current) => current || window.location.origin);
  }, [defaultServer]);
  const [includeOrg, setIncludeOrg] = useState(true);
  const [qr, setQr] = useState<string | null>(null);

  const normalized = normalizeServerUrl(server, { allowHttp: true });
  const link = normalized.ok
    ? buildSetupLink({
        server: normalized.url,
        ...(includeOrg && slug ? { tenant: slug } : {}),
      })
    : null;

  useEffect(() => {
    let cancelled = false;
    if (!link) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no valid address, no code
      setQr(null);
      return;
    }
    void QRCode.toDataURL(link, { margin: 2, width: QR_SIZE, errorCorrectionLevel: 'M' }).then(
      (url) => {
        if (!cancelled) setQr(url);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [link]);

  return (
    <section
      aria-labelledby="org-mobile-app"
      className="flex max-w-2xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="mobile-app-connect"
    >
      <div>
        <h2 id="org-mobile-app" className="text-lg font-semibold text-text">
          {t('mobileApp.heading')}
        </h2>
        <p className="text-base text-muted">{t('mobileApp.description')}</p>
      </div>
      <Field
        label={t('mobileApp.server')}
        hint={t('mobileApp.serverHint')}
        error={normalized.ok || !server.trim() ? undefined : t('mobileApp.serverInvalid')}
      >
        {(control) => (
          <Input
            {...control}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={server}
            invalid={!normalized.ok && !!server.trim()}
            onChange={(event) => setServer(event.target.value)}
          />
        )}
      </Field>
      {slug ? (
        <Checkbox
          label={t('mobileApp.includeOrganisation', { slug })}
          checked={includeOrg}
          onCheckedChange={(v) => setIncludeOrg(v === true)}
        />
      ) : null}
      {normalized.ok && normalized.url.startsWith('http://') ? (
        <Banner tone="warning">{t('mobileApp.httpWarning')}</Banner>
      ) : null}
      {link && qr ? (
        <div className="flex flex-col items-start gap-4 sm:flex-row">
          {/* A QR code needs dark modules on a light background in every theme. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL, nothing to optimise */}
          <img
            src={qr}
            alt={t('mobileApp.qrAlt', { server: normalized.ok ? normalized.url : '' })}
            width={QR_SIZE}
            height={QR_SIZE}
            className="rounded-md border border-border bg-white"
            data-testid="mobile-setup-qr"
          />
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm text-muted">{t('mobileApp.steps')}</p>
            <p className="text-sm text-muted">{t('mobileApp.linkLabel')}</p>
            <code className="font-tag text-sm break-all text-text" data-testid="mobile-setup-link">
              {link}
            </code>
          </div>
        </div>
      ) : null}
    </section>
  );
}
