'use client';

import { useState } from 'react';
import { cn } from '@/lib/cn';
import { usePublicSettings, type PublicImage } from '@/lib/public-settings';

export interface ServiceLogo {
  image: PublicImage;
  onError: () => void;
}

/**
 * The operator's logo (ED-101) to show in place of the product's own mark, always with the product's name; or null: none is set, or it cannot be
 * loaded. `compact` (the narrow rail) prefers the favicon, which is square.
 */
export function useServiceLogo(compact = false): ServiceLogo | null {
  const { logo, favicon } = usePublicSettings();
  const [broken, setBroken] = useState<string | null>(null);
  const image = compact ? (favicon ?? logo) : logo;
  if (!image || broken === image.url) return null;
  return {
    image,
    onError: () => setBroken(image.url),
  };
}

/** Decorative: the product's name is always written with it. */
export function LogoImage({ logo, className }: { logo: ServiceLogo; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a static export has no image optimiser
    <img
      src={logo.image.url}
      width={logo.image.width}
      height={logo.image.height}
      alt=""
      data-testid="service-logo"
      className={cn('h-auto w-auto object-contain', className)}
      onError={logo.onError}
    />
  );
}
