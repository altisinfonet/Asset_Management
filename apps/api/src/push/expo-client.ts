/**
 * Expo's push service (M6-MOBL-03, ED-95): `POST <base>/send` with up to 100 messages, `POST <base>/getReceipts` with up
 * to 1000 ticket ids (docs.expo.dev/push-notifications/sending-notifications). The worker is the only caller.
 *
 * Retries: a network error, a timeout, `429` or a `5xx` is retried here a few times with a growing pause (Expo asks
 * for exponential backoff); what still fails is thrown as {@link ExpoUnavailableError} and the caller keeps the
 * messages for the next run. A `4xx` other than `429` is a request Expo refuses as a whole (a bad access token, a
 * malformed body): {@link ExpoRefusedError}, not retried.
 */

/** One message as Expo takes it (only what we send). */
export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  /** Ids and the type only (ED-95: never names, tags or any personal data). */
  data: Record<string, string>;
  sound: 'default';
  priority: 'high';
  channelId?: string;
}

/** Expo's answer for one message, in the order of the request. */
export type ExpoTicket =
  | { status: 'ok'; id: string }
  | { status: 'error'; message?: string; details?: { error?: string } };

export type ExpoReceipt =
  { status: 'ok' } | { status: 'error'; message?: string; details?: { error?: string } };

export const SEND_BATCH = 100;
export const RECEIPT_BATCH = 1000;

/** A push token of the Expo app: `ExponentPushToken[...]` (or the newer `ExpoPushToken[...]`). */
export const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/;

export class ExpoUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpoUnavailableError';
  }
}

export class ExpoRefusedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ExpoRefusedError';
  }
}

export interface ExpoPushClientOptions {
  /** `https://exp.host/--/api/v2/push` (the fake Expo server in tests). */
  baseUrl: string;
  accessToken?: string;
  fetch?: typeof fetch;
  /** Attempts per request (default 3) and the first pause in ms (default 1000, doubled each time). */
  attempts?: number;
  backoffMs?: number;
  timeoutMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class ExpoPushClient {
  private readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly attempts: number;
  private readonly backoffMs: number;
  private readonly timeoutMs: number;

  constructor(private readonly options: ExpoPushClientOptions) {
    this.base = options.baseUrl.replace(/\/+$/, '');
    this.fetchFn = options.fetch ?? fetch;
    this.attempts = Math.max(1, options.attempts ?? 3);
    this.backoffMs = options.backoffMs ?? 1000;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** Sends up to {@link SEND_BATCH} messages; the tickets come back in the same order. */
  async send(messages: readonly ExpoMessage[]): Promise<ExpoTicket[]> {
    if (messages.length === 0) return [];
    if (messages.length > SEND_BATCH) {
      throw new Error(`Expo takes at most ${SEND_BATCH} messages per request`);
    }
    const body = (await this.post('/send', messages)) as { data?: unknown };
    const data = Array.isArray(body.data) ? (body.data as ExpoTicket[]) : null;
    if (!data || data.length !== messages.length) {
      throw new ExpoUnavailableError('Expo answered without one ticket per message');
    }
    return data;
  }

  /** The receipts of up to {@link RECEIPT_BATCH} tickets; a ticket Expo has no receipt for yet is absent. */
  async receipts(ids: readonly string[]): Promise<Record<string, ExpoReceipt>> {
    if (ids.length === 0) return {};
    if (ids.length > RECEIPT_BATCH) {
      throw new Error(`Expo takes at most ${RECEIPT_BATCH} receipt ids per request`);
    }
    const body = (await this.post('/getReceipts', { ids })) as { data?: unknown };
    const data = body.data;
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, ExpoReceipt>)
      : {};
  }

  private async post(path: string, payload: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-encoding': 'gzip, deflate',
      'content-type': 'application/json',
    };
    if (this.options.accessToken) headers.authorization = `Bearer ${this.options.accessToken}`;
    let last = 'no attempt';
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      if (attempt > 0) await sleep(this.backoffMs * 2 ** (attempt - 1));
      let res: Response;
      try {
        res = await this.fetchFn(`${this.base}${path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        last = err instanceof Error ? err.name : 'network error';
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        last = `HTTP ${res.status}`;
        await res.text().catch(() => '');
        continue;
      }
      const text = await res.text();
      if (!res.ok) {
        // the body names the problem (`errors[].code`); never the access token, never a push token we sent
        let code = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { errors?: Array<{ code?: unknown }> };
          const first = parsed.errors?.[0]?.code;
          if (typeof first === 'string') code = `${code} ${first.slice(0, 60)}`;
        } catch {
          // not JSON
        }
        throw new ExpoRefusedError(res.status, `Expo refused the request (${code})`);
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        last = 'an answer that is not JSON';
        continue;
      }
    }
    throw new ExpoUnavailableError(`Expo push service unavailable (${last})`);
  }
}
