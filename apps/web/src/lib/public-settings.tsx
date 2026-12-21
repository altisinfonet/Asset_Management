'use client';

import type { components } from '@axemtra/api-client';
import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getApi } from '@/lib/api';
import { routes } from '@/lib/routes';

/**
 * What the operator set for everybody in Settings (ED-101): the support address, the logo and the favicon, read from
 * `GET /v1/public/settings` without a session. The last answer is kept in this browser, so the next visit starts with
 * the right logo and an unreachable server changes nothing; without one, the product's own mark and address.
 */
export type PublicSettings = components['schemas']['PublicSettings'];
export type PublicImage = components['schemas']['PublicImage'];

export const PUBLIC_SETTINGS_KEY = 'assettracker.public-settings';
/** An open page asks again when it is looked at after this long. */
const REFRESH_MS = 5 * 60_000;

const DEFAULTS: PublicSettings = { support_email: SUPPORT_EMAIL, logo: null, favicon: null };

/** Only our own public images are ever shown: a changed or old copy in the browser cannot name another address. */
const IMAGE_URL = /^\/v1\/public\/images\/[0-9a-f]{64}\.png$/;

function imageOf(value: unknown): PublicImage | null {
  const image = value as Partial<PublicImage> | null | undefined;
  return typeof image?.url === 'string' &&
    IMAGE_URL.test(image.url) &&
    Number(image.width) > 0 &&
    Number(image.height) > 0
    ? { url: image.url, width: Number(image.width), height: Number(image.height) }
    : null;
}

/** The settings of an answer or of the stored copy; null when it is not one. */
export function publicSettingsOf(value: unknown): PublicSettings | null {
  const raw = value as Partial<PublicSettings> | null | undefined;
  if (typeof raw?.support_email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(raw.support_email))
    return null;
  return {
    support_email: raw.support_email,
    logo: imageOf(raw.logo),
    favicon: imageOf(raw.favicon),
  };
}

function stored(): PublicSettings | null {
  try {
    return publicSettingsOf(JSON.parse(window.localStorage.getItem(PUBLIC_SETTINGS_KEY) ?? 'null'));
  } catch {
    return null;
  }
}

const Context = createContext<PublicSettings>(DEFAULTS);

export const usePublicSettings = (): PublicSettings => useContext(Context);
/** The address people write to for help: the operator's, else the product's. */
export const useSupportEmail = (): string => usePublicSettings().support_email;

export function PublicSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings>(DEFAULTS);
  useEffect(() => {
    const copy = stored();
    // read after mount: the static export renders without a window
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the stored copy is only readable in the browser
    if (copy) setSettings(copy);
    let gone = false;
    let askedAt = 0;
    const ask = async () => {
      askedAt = Date.now();
      try {
        const { data } = await getApi().http.GET('/v1/public/settings', {});
        const next = publicSettingsOf(data);
        if (gone || !next) return;
        setSettings(next);
        window.localStorage.setItem(PUBLIC_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // offline, an older server or blocked storage: what is shown stays
      }
    };
    void ask();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - askedAt > REFRESH_MS) void ask();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return (
    <Context.Provider value={settings}>
      <Favicon url={settings.favicon?.url ?? null} />
      {children}
    </Context.Provider>
  );
}

const ours = () => document.head.querySelector<HTMLLinkElement>('link[data-service-favicon]');

/**
 * The operator's favicon in place of the product's (the tab icon of the operator console itself stays the product's).
 * The product's links are switched off, not removed: they belong to the framework, which may put them back on a
 * navigation, so the head is watched while the operator's icon is shown. The browser takes the icons when a link is
 * added and does not look again when one is switched off (Chrome), so ours is then added anew, as the last one
 * (AUDIT B.141: after a reload the tab went back to the product's icon).
 */
function Favicon({ url }: { url: string | null }) {
  const pathname = usePathname();
  const inConsole = pathname === routes.operator || pathname?.startsWith(`${routes.operator}/`);
  const shown = inConsole ? null : url;
  useEffect(() => {
    if (!shown) return;
    const apply = () => {
      let switchedOff = false;
      for (const link of document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="icon"]:not([data-service-favicon])',
      )) {
        link.rel = 'product-icon';
        switchedOff = true;
      }
      if (ours() && !switchedOff) return;
      ours()?.remove();
      const link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/png';
      link.href = shown;
      link.dataset.serviceFavicon = '';
      document.head.append(link);
    };
    apply();
    const watcher = new MutationObserver(apply);
    watcher.observe(document.head, { childList: true });
    return () => {
      watcher.disconnect();
      ours()?.remove();
      for (const link of document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="product-icon"]',
      )) {
        link.rel = 'icon';
      }
    };
  }, [shown]);
  return null;
}
