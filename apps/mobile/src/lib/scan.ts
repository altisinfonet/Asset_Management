import { ApiError, type components, type TypedClient } from '@assettracker/api-client';
import { extractScanCode, isScannable } from '@assettracker/schemas';
import { NetworkError } from './auth-client';
import { rememberLabel } from './label-names';

/**
 * Label scanning on the phone (M3-SCAN-01, M3-SCAN-02; ED-45): what the camera looks for, which reads
 * count (repeats of the same code are ignored for a moment), and what `GET /v1/scan/resolve` made of
 * a code. Plain TypeScript, unit tested without a camera.
 */

export type ScanResolveResult = components['schemas']['ScanResolveResult'];
export type Asset = components['schemas']['Asset'];

/**
 * The symbologies the camera decodes. The label's QR and Code128 (M2-TAG), DataMatrix for small labels,
 * Code39 and EAN-13 because many manufacturer and older asset stickers carry them (cheap: the same
 * decoder). Fewer types keep Android's decoder fast, so nothing else is enabled.
 */
export const BARCODE_TYPES = ['qr', 'code128', 'datamatrix', 'code39', 'ean13'] as const;

/** A second read of the same code within this window is the same label still in view: ignored. */
export const REPEAT_WINDOW_MS = 2000;

/**
 * Decides which camera reads start a lookup: none while one is running (or a result is on screen),
 * and not the same code again within `REPEAT_WINDOW_MS`. A camera reports a code in view many times
 * a second; without this one label would open the card again and again.
 */
export class ScanGate {
  private busy = false;
  private lastCode: string | null = null;
  private lastAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly windowMs = REPEAT_WINDOW_MS) {}

  /**
   * `true`: look this code up now (the gate is then busy until `release`). `typed`: a code entered by
   * hand counts even when it repeats the last one (only a running lookup stops it).
   */
  accept(code: string, now: number, typed = false): boolean {
    if (this.busy) return false;
    if (!typed && code === this.lastCode && now - this.lastAt < this.windowMs) {
      // still in view: keep the window open from the latest sighting
      this.lastAt = now;
      return false;
    }
    this.busy = true;
    this.lastCode = code;
    this.lastAt = now;
    return true;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  /** The lookup is over (the result was shown or dismissed): reads count again. */
  release(now?: number): void {
    this.busy = false;
    if (now !== undefined) this.lastAt = now;
  }

  /**
   * Back on the scanner (from the card, or the tab shown again): the label that was just looked up is
   * probably still in front of the camera, so it is ignored for one more window; any other code is
   * read at once.
   */
  resume(now: number): void {
    this.busy = false;
    this.lastAt = now;
  }
}

export type ScanOutcome =
  | { kind: 'asset'; code: string; result: ScanResolveResult }
  /** An accessory or consumable label: shown in the web app for now. */
  | { kind: 'other'; code: string; entity: 'accessory' | 'consumable'; name: string }
  /** Unknown, another organisation's, or outside the user's locations: indistinguishable (no leak). */
  | { kind: 'not-found'; code: string }
  /** A serial number shared by several assets (`409`). */
  | { kind: 'ambiguous'; code: string }
  /** Too many lookups that found nothing (`429`). */
  | { kind: 'throttled'; code: string; retryAfterSeconds?: number }
  | { kind: 'offline'; code: string }
  | { kind: 'error'; code: string; message: string };

/**
 * Resolves what the camera read (a label URL on any host, a label code, an asset tag, a serial) with
 * one call. Every answer that is not a match reads "not found", including `403`, so the screen never
 * tells an existing record from a missing one.
 */
export async function resolveCode(api: TypedClient, raw: string): Promise<ScanOutcome> {
  const code = extractScanCode(raw);
  if (!isScannable(code)) return { kind: 'not-found', code };
  try {
    const { data } = await api.GET('/v1/scan/resolve', { params: { query: { code } } });
    if (!data) return { kind: 'error', code, message: 'The server sent no answer.' };
    if (data.entity_type === 'asset') {
      // Later offline scans of this label show the tag (B.51).
      rememberLabel(data.asset.label_code, data.asset.asset_tag);
      rememberLabel(code, data.asset.asset_tag);
      return { kind: 'asset', code, result: data };
    }
    if (data.entity_type === 'accessory') {
      return { kind: 'other', code, entity: 'accessory', name: data.accessory.name };
    }
    return { kind: 'other', code, entity: 'consumable', name: data.consumable.name };
  } catch (err) {
    if (err instanceof NetworkError) return { kind: 'offline', code };
    if (err instanceof ApiError) {
      if (err.status === 404 || err.status === 403) return { kind: 'not-found', code };
      if (err.status === 409) return { kind: 'ambiguous', code };
      if (err.status === 429) {
        return {
          kind: 'throttled',
          code,
          ...(err.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: err.retryAfterSeconds }
            : {}),
        };
      }
      if (err.status === 401) {
        return { kind: 'error', code, message: 'You were signed out. Sign in again.' };
      }
    }
    return { kind: 'error', code, message: 'Something went wrong. Try again.' };
  }
}

/** The title and sentence a scan that found no asset shows (MOB-02 states). */
export function problemText(outcome: Exclude<ScanOutcome, { kind: 'asset' }>): {
  title: string;
  body: string;
} {
  switch (outcome.kind) {
    case 'not-found':
      return {
        title: 'No asset with that label',
        body: `Nothing matches ${outcome.code} in your organisation and locations. Check the label, or enter the tag by hand.`,
      };
    case 'ambiguous':
      return {
        title: 'Several assets have this serial number',
        body: 'Scan the asset label or enter the asset tag instead.',
      };
    case 'throttled':
      return {
        title: 'Too many lookups found nothing',
        body: `Wait ${outcome.retryAfterSeconds ? `${Math.ceil(outcome.retryAfterSeconds / 60)} min` : 'a few minutes'}, then try again.`,
      };
    case 'offline':
      return {
        title: 'No connection to the server',
        body: 'Check the Wi-Fi or mobile data, then try again.',
      };
    case 'other':
      return {
        title: `${outcome.entity === 'accessory' ? 'Accessory' : 'Consumable'}: ${outcome.name}`,
        body: `This label belongs to ${outcome.entity === 'accessory' ? 'an accessory' : 'a consumable'}. The app shows assets only for now; open it in the web app.`,
      };
    case 'error':
      return { title: 'The lookup failed', body: outcome.message };
  }
}

/** One custody or repair action of the card (MOB-03), and the release that brings it to the phone. */
export interface CardAction {
  key: 'checkout' | 'checkin' | 'transfer' | 'open_repair';
  title: string;
  arrives: string;
}

const CARD_ACTIONS: CardAction[] = [
  { key: 'checkin', title: 'Check in', arrives: '0.3.3' },
  { key: 'checkout', title: 'Check out', arrives: '0.3.3' },
  { key: 'transfer', title: 'Transfer', arrives: '0.3.3' },
  { key: 'open_repair', title: 'Log a repair', arrives: '0.3.4' },
];

/**
 * The card's actions: those the server allows for this asset now and for this user
 * (`allowed_actions`, architecture 6.a), in the wireframe's order. Editing stays in the web app.
 */
export function cardActions(allowed: readonly string[]): CardAction[] {
  return CARD_ACTIONS.filter((a) => allowed.includes(a.key));
}
