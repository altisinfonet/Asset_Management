import {
  APP_LATEST_VERSION_HEADER,
  APP_MIN_VERSION_HEADER,
  APP_UPDATE_REQUIRED,
  APP_VERSION_HEADER,
  type CapabilitiesResponse,
  versionAtLeast,
} from '@assettracker/schemas';

/**
 * The minimum app version on the phone (M3-QA-03, ED-56). Every request to the server carries the app's
 * version (`X-App-Version`); every answer to it says the oldest version the server serves and, when
 * set, the newest release. Below the minimum (or a `426 app-update-required`) the app shows the full
 * screen **Update required**; between the minimum and the newest release, a dismissable banner. The
 * retry queue keeps everything while an update is required: a refused request counts as "no answer"
 * (`UpdateRequiredError`), so the action stays queued and is sent after the update.
 */
export interface AppUpdateState {
  /** This app's version. */
  appVersion: string;
  /** The oldest version the server serves (null until the server said). */
  minVersion: string | null;
  /** The newest release the server knows of (null: none configured). */
  latestVersion: string | null;
  /** The server no longer serves this app version. */
  required: boolean;
  /** A newer release exists (and an update is not required). */
  available: boolean;
}

export class AppVersionGate {
  private state: AppUpdateState;
  private readonly listeners = new Set<() => void>();

  constructor(readonly appVersion: string) {
    this.state = this.make(null, null, false);
  }

  /** The header every request to the server carries. */
  get header(): Record<string, string> {
    return { [APP_VERSION_HEADER]: this.appVersion };
  }

  snapshot = (): AppUpdateState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Reads the answer of a request: `426 app-update-required`, or the version headers. */
  observe(res: Pick<Response, 'status' | 'headers'>): void {
    const min = valid(res.headers.get(APP_MIN_VERSION_HEADER));
    const latest = valid(res.headers.get(APP_LATEST_VERSION_HEADER));
    if (res.status === 426) {
      this.set(min ?? this.state.minVersion, latest, true);
      return;
    }
    if (!min) return; // an answer without the headers (a server before 0.3.6, a proxy page) says nothing
    this.set(min, latest, !versionAtLeast(this.appVersion, min));
  }

  /** What `GET /v1/capabilities` said (Connect, Check again). */
  fromCapabilities(caps: CapabilitiesResponse): void {
    const min = caps.mobile.min_app_version;
    this.set(
      min,
      valid(caps.mobile.latest_app_version ?? null),
      !versionAtLeast(this.appVersion, min),
    );
  }

  /** Another server (or none): forget what the previous one said. */
  reset(): void {
    this.set(null, null, false);
  }

  private set(min: string | null, latest: string | null, required: boolean): void {
    const next = this.make(min, latest, required);
    const s = this.state;
    if (
      s.minVersion === next.minVersion &&
      s.latestVersion === next.latestVersion &&
      s.required === next.required
    )
      return;
    this.state = next;
    for (const l of this.listeners) l();
  }

  private make(min: string | null, latest: string | null, required: boolean): AppUpdateState {
    return {
      appVersion: this.appVersion,
      minVersion: min,
      latestVersion: latest,
      required,
      available: !required && !!latest && !versionAtLeast(this.appVersion, latest),
    };
  }
}

function valid(v: string | null | undefined): string | null {
  return v && /^\d+\.\d+\.\d+$/.test(v.trim()) ? v.trim() : null;
}

/** The problem code of a refused old app. */
export const UPDATE_REQUIRED_CODE = APP_UPDATE_REQUIRED;

/**
 * A `fetch` that sends the app version and reads the answer's version headers. Used for every request
 * to the server (sign-in, tokens, API calls, the Connect checks); never for the photo upload to the
 * file storage, which is another host.
 */
export function versionedFetch(base: typeof fetch, gate: AppVersionGate): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    for (const [k, v] of Object.entries(gate.header)) headers.set(k, v);
    const res =
      input instanceof Request
        ? await base(new Request(input, { headers }))
        : await base(input, { ...init, headers });
    gate.observe(res);
    return res;
  };
}
