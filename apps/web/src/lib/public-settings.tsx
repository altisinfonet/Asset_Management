'use client';

import type { components } from '@axemtra/api-client';
import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { getApi } from '@/lib/api';

/**
 * What the operator set for everybody in Settings (ED-101): the support address, the logo and the favicon, read from
 * `GET /v1/public/settings` without a session. The last answer is kept in this browser, so the next visit starts with
 * the right logo and an unreachable server changes nothing; without one, the product's own mark and address.
 */
export type PublicSettings = Omit<components['schemas']['PublicSettings'], 'file_origins'>;
export type PublicImage = components['schemas']['PublicImage'];

export const PUBLIC_SETTINGS_KEY = 'assettracker.public-settings';
/** An open page asks again when it is looked at after this long. */
const REFRESH_MS = 5 * 60_000;

const DEFAULTS: PublicSettings = {
  support_email: SUPPORT_EMAIL,
  logo: null,
  favicon: null,
  touch_icon: null,
};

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
    touch_icon: imageOf(raw.touch_icon),
  };
}

function stored(): PublicSettings | null {
  try {
    return publicSettingsOf(JSON.parse(window.localStorage.getItem(PUBLIC_SETTINGS_KEY) ?? 'null'));
  } catch {
    return null;
  }
}

function keep(settings: PublicSettings): void {
  try {
    window.localStorage.setItem(PUBLIC_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // blocked storage: the next visit asks the server
  }
}

const Context = createContext<PublicSettings>(DEFAULTS);

type Branding = Pick<PublicSettings, 'logo' | 'favicon' | 'touch_icon'>;
const ShowBranding = createContext<(branding: Branding) => void>(() => undefined);
/** For the operator console: shows the logo and the tab icon just saved in this browser at once. */
export const useShowBranding = () => useContext(ShowBranding);

export const usePublicSettings = (): PublicSettings => useContext(Context);
/** The address people write to for help: the operator's, else the product's. */
export const useSupportEmail = (): string => usePublicSettings().support_email;

export function PublicSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings>(DEFAULTS);
  const showBranding = useCallback(({ logo, favicon, touch_icon }: Branding) => {
    setSettings((now) => {
      const next = {
        ...now,
        logo: imageOf(logo),
        favicon: imageOf(favicon),
        touch_icon: imageOf(touch_icon),
      };
      keep(next);
      return next;
    });
  }, []);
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
        const { data } = await getApi().http.GET('/v1/public/settings', {
          // never the browser's copy of up to a minute ago: a reload right after a change shows the change
          cache: 'no-cache',
        });
        const next = publicSettingsOf(data);
        if (gone || !next) return;
        setSettings(next);
        keep(next);
      } catch {
        // offline or an older server: what is shown stays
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
      <PageIcon rel="icon" url={settings.favicon?.url ?? null} />
      <PageIcon rel="apple-touch-icon" url={settings.touch_icon?.url ?? null} />
      <ShowBranding.Provider value={showBranding}>{children}</ShowBranding.Provider>
    </Context.Provider>
  );
}

/**
 * The operator's favicon in place of the product's, on every page, the operator console too (founder 2026-12-21); and
 * its version for an iPhone's home screen (`apple-touch-icon`, read when somebody adds the app there; AUDIT B.144).
 * The product's links are switched off, not removed: they belong to the framework, which may put them back on a
 * navigation, so the head is watched while the operator's icon is shown. The browser takes the icons when a link is
 * added and does not look again when one is switched off (Chrome), so ours is then added anew, as the last one
 * (AUDIT B.141: after a reload the tab went back to the product's icon).
 */
function PageIcon({ rel, url: shown }: { rel: 'icon' | 'apple-touch-icon'; url: string | null }) {
  useEffect(() => {
    if (!shown) return;
    const off = `product-${rel}`;
    const ours = () =>
      document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"][data-service-favicon]`);
    const apply = () => {
      let switchedOff = false;
      for (const link of document.head.querySelectorAll<HTMLLinkElement>(
        `link[rel="${rel}"]:not([data-service-favicon])`,
      )) {
        link.rel = off;
        switchedOff = true;
      }
      if (ours() && !switchedOff) return;
      ours()?.remove();
      const link = document.createElement('link');
      link.rel = rel;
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
      for (const link of document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${off}"]`)) {
        link.rel = rel;
      }
    };
  }, [rel, shown]);
  return null;
}
