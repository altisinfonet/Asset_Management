/**
 * The device camera for label scanning (M3-WEB-01, ED-57): whether this page may use it at all, opening
 * the back camera (or a chosen one), the problems in plain categories, the torch, and stopping every
 * track so the camera light goes off.
 */

/** Why the camera cannot be used, each with its own message in the dialog. */
export type CameraProblem =
  /** The page is on plain http and not localhost: browsers only offer the camera to secure pages. */
  | 'insecure'
  /** The browser has no camera API at all (or no way to decode). */
  | 'unsupported'
  /** The person, or a browser or system setting, refused the camera. */
  | 'denied'
  /** No camera is connected. */
  | 'no-camera'
  /** Another app or tab is using the camera. */
  | 'busy'
  /** Anything else. */
  | 'failed';

export interface CameraEnvironment {
  isSecureContext: boolean;
  mediaDevices?: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>;
}

export function browserCamera(): CameraEnvironment {
  if (typeof window === 'undefined') return { isSecureContext: false };
  return {
    isSecureContext: window.isSecureContext,
    mediaDevices: typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
  };
}

/** A problem known before asking for the camera, or null when the browser may offer it. */
export function cameraBlocker(env: CameraEnvironment = browserCamera()): CameraProblem | null {
  // Browsers hide `navigator.mediaDevices` on insecure pages, so check that first: on
  // http://192.168.x.x the right advice is "use https or localhost", not "use another browser".
  if (!env.isSecureContext) return 'insecure';
  if (!env.mediaDevices || typeof env.mediaDevices.getUserMedia !== 'function')
    return 'unsupported';
  return null;
}

/** Maps a `getUserMedia` failure (a DOMException by name) to one of our problems. */
export function cameraProblemOf(err: unknown): CameraProblem {
  const name = (err as { name?: string } | null)?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'SecurityError':
      return 'insecure';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-camera';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'failed';
  }
}

/** Asks for a camera: the one chosen, else the back camera where there is one. */
export async function openCamera(
  deviceId: string | null,
  env: CameraEnvironment = browserCamera(),
): Promise<MediaStream> {
  const devices = env.mediaDevices;
  if (!devices) throw Object.assign(new Error('no camera API'), { name: 'NotSupportedError' });
  const video: MediaTrackConstraints = deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: 'environment' } };
  return devices.getUserMedia({
    audio: false,
    video: { ...video, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
}

/** Stops every track of the stream (the camera light goes off). Safe to call twice or with null. */
export function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // already stopped
    }
  }
}

export interface CameraChoice {
  deviceId: string;
  label: string;
}

/** The video inputs (labels are only filled in once the person has allowed the camera). */
export async function listCameras(
  env: CameraEnvironment = browserCamera(),
): Promise<CameraChoice[]> {
  const devices = env.mediaDevices;
  if (!devices || typeof devices.enumerateDevices !== 'function') return [];
  try {
    const all = await devices.enumerateDevices();
    return all
      .filter((device) => device.kind === 'videoinput' && device.deviceId)
      .map((device) => ({ deviceId: device.deviceId, label: device.label }));
  } catch {
    return [];
  }
}

/** Whether the stream's camera has a torch we can switch (Chrome on Android, mostly). */
export function hasTorch(stream: MediaStream | null): boolean {
  const track = stream?.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    return !!(track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean }).torch;
  } catch {
    return false;
  }
}

export async function setTorch(stream: MediaStream | null, on: boolean): Promise<boolean> {
  const track = stream?.getVideoTracks()[0];
  if (!track) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}
