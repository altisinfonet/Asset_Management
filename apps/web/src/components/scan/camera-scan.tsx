'use client';

import { Camera, Flashlight, FlashlightOff } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Banner } from '@/components/ui/banner';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import {
  browserCamera,
  cameraBlocker,
  cameraProblemOf,
  hasTorch,
  listCameras,
  openCamera,
  setTorch,
  stopStream,
  type CameraChoice,
  type CameraEnvironment,
  type CameraProblem,
} from '@/lib/scan/camera/camera';
import { createDecoder, type Decoder } from '@/lib/scan/camera/decoder';
import { ScanGate } from '@/lib/scan/camera/gate';
import {
  clock,
  median,
  scanTimings,
  useScanTimings,
  type ScanTimings,
} from '@/lib/scan/camera/timings';
import { cn } from '@/lib/cn';

/** What the screen made of a code read by the camera (shown in the dialog on continuous screens). */
export interface CameraScanResult {
  ok: boolean;
  message?: string;
  /** The colour of the message when it is more than right or wrong (a stocktake's "unexpected"). */
  tone?: StatusTone;
}

type StatusTone = 'success' | 'info' | 'warning' | 'danger';
const TONE_CLASS: Record<StatusTone, string> = {
  success: 'border-success bg-success-subtle text-success-text',
  info: 'border-info bg-info-subtle text-info-text',
  warning: 'border-warning bg-warning-subtle text-warning-text',
  danger: 'border-danger bg-danger-subtle text-danger-text',
};

/**
 * Gets every code the camera reads: the same handler the screen uses for a typed or wedge-scanned
 * code, so a camera read and a typed one take exactly the same path.
 */
export type CameraScanHandler = (
  code: string,
) => Promise<CameraScanResult | void> | CameraScanResult | void;

/** How often a frame is handed to the decoder while nothing is being handled. */
export const FRAME_INTERVAL_MS = 120;
/** Decoder failures in a row after which the camera is reported as unusable in this browser. */
const MAX_DECODE_FAILURES = 15;

export interface CameraScanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCode: CameraScanHandler;
  /**
   * Keep scanning after a read (stocktake counting, the loan desk, batch check-in / check-out), with
   * the same label ignored for a moment; otherwise the first read closes the dialog.
   */
  continuous?: boolean;
  /** Test seams: the decoder, the camera API and the timings store. */
  decoderFactory?: () => Promise<Decoder>;
  camera?: CameraEnvironment;
  timings?: ScanTimings;
  /** Where focus goes when the dialog closes (the button that opened it). */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * "Scan with camera" (M3-WEB-01, ED-57): the live preview, "Point the camera at the label", a camera
 * switcher when there is more than one, the torch where the camera has one, and Close. Esc closes,
 * focus is trapped (the app's Dialog), and every read is announced. The camera is released when the
 * dialog closes, unmounts or the page changes, and after the read on a single-read screen.
 */
export function CameraScanDialog({
  open,
  onOpenChange,
  onCode,
  continuous = false,
  decoderFactory,
  camera,
  timings = scanTimings,
  returnFocus,
}: CameraScanDialogProps) {
  const { t } = useI18n();
  const pathname = usePathname();

  // a page change closes the camera (the stream stops with the session)
  const shownAt = useRef(pathname);
  useEffect(() => {
    if (shownAt.current === pathname) return;
    shownAt.current = pathname;
    if (open) onOpenChange(false);
  }, [pathname, open, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        data-testid="camera-scan-dialog"
        onCloseAutoFocus={(event) => {
          // without a Radix DialogTrigger the dialog would leave focus on the page body
          const target = returnFocus?.current;
          if (target && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('cameraScan.title')}</DialogTitle>
          <DialogDescription>
            {continuous ? t('cameraScan.descriptionContinuous') : t('cameraScan.descriptionOnce')}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <CameraSession
            onCode={onCode}
            continuous={continuous}
            onDone={() => onOpenChange(false)}
            decoderFactory={decoderFactory}
            camera={camera}
            timings={timings}
          />
        ) : null}
        <TimingsDisclosure timings={timings} />
        <DialogFooter>
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Phase =
  { kind: 'starting' } | { kind: 'scanning' } | { kind: 'problem'; problem: CameraProblem };

function CameraSession({
  onCode,
  continuous,
  onDone,
  decoderFactory = createDecoder,
  camera,
  timings,
}: {
  onCode: CameraScanHandler;
  continuous: boolean;
  onDone: () => void;
  decoderFactory?: () => Promise<Decoder>;
  camera?: CameraEnvironment;
  timings: ScanTimings;
}) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });
  const [cameras, setCameras] = useState<CameraChoice[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [torch, setTorchState] = useState<{ available: boolean; on: boolean }>({
    available: false,
    on: false,
  });
  const [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<(CameraScanResult & { code: string }) | null>(null);

  // the latest props without restarting the camera
  const latest = useRef({ onCode, continuous, onDone, timings });
  useEffect(() => {
    latest.current = { onCode, continuous, onDone, timings };
  });

  const release = useCallback(() => {
    stopStream(stream.current);
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  useEffect(() => {
    const env = camera ?? browserCamera();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gate = new ScanGate();

    const fail = (problem: CameraProblem) => {
      if (cancelled) return;
      release();
      setPhase({ kind: 'problem', problem });
    };

    const handle = async (decoder: Decoder, code: string, decodeMs: number) => {
      const startedAt = clock();
      const { onCode: handler, continuous: keepGoing, onDone: done } = latest.current;
      if (!keepGoing) {
        // one read per opening: the camera goes off at once and the screen shows the result
        cancelled = true;
        release();
        done();
      } else {
        setLast({ code, ok: true, tone: 'info' });
      }
      let result: CameraScanResult | void;
      try {
        result = await handler(code);
      } catch {
        result = { ok: false };
      }
      latest.current.timings.record({
        ms: clock() - startedAt,
        decodeMs,
        decoder: decoder.kind,
        outcome: result && !result.ok ? 'problem' : 'ok',
      });
      if (!cancelled) {
        setLast({
          code,
          ok: result ? result.ok : true,
          message: result?.message,
          tone: result?.tone,
        });
        gate.release(Date.now());
      }
    };

    const start = async () => {
      const blocker = cameraBlocker(env);
      if (blocker) return fail(blocker);
      const decoding = decoderFactory().then(
        (decoder) => ({ decoder }),
        () => ({ decoder: null }),
      );
      let opened: MediaStream;
      try {
        opened = await openCamera(deviceId, env);
      } catch (err) {
        return fail(cameraProblemOf(err));
      }
      if (cancelled) {
        stopStream(opened);
        return;
      }
      stream.current = opened;
      const element = video.current;
      if (element) {
        element.srcObject = opened;
        try {
          await element.play();
        } catch {
          // autoplay of a muted inline video is allowed; a refused play() still shows frames once ready
        }
      }
      void listCameras(env).then((found) => {
        if (!cancelled) setCameras(found);
      });
      setTorchState({ available: hasTorch(opened), on: false });
      const { decoder } = await decoding;
      if (cancelled) return;
      if (!decoder) return fail('unsupported');
      setPhase({ kind: 'scanning' });

      let failures = 0;
      const tick = async () => {
        if (cancelled) return;
        const frame = video.current;
        if (frame && frame.readyState >= 2 && !gate.isBusy) {
          const before = clock();
          try {
            const codes = await decoder.detect(frame);
            failures = 0;
            const decodeMs = clock() - before;
            const code = codes[0];
            if (!cancelled && code && gate.accept(code, Date.now())) {
              void handle(decoder, code, decodeMs);
            }
          } catch {
            failures += 1;
            if (failures >= MAX_DECODE_FAILURES) return fail('unsupported');
          }
        }
        if (!cancelled) timer = setTimeout(() => void tick(), FRAME_INTERVAL_MS);
      };
      void tick();
    };

    void start();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      release();
    };
  }, [attempt, deviceId, camera, decoderFactory, release]);

  const problem = phase.kind === 'problem' ? phase.problem : null;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="flex flex-col gap-3" data-testid="camera-session" data-phase={phase.kind}>
      {problem ? (
        <Banner
          tone={problem === 'unsupported' || problem === 'insecure' ? 'warning' : 'danger'}
          title={t(`cameraScan.problems.${problem}.title`)}
          action={
            problem === 'insecure' || problem === 'unsupported' ? null : (
              <Button
                size="sm"
                onClick={() => {
                  setPhase({ kind: 'starting' });
                  setAttempt((n) => n + 1);
                }}
              >
                {t('common.retry')}
              </Button>
            )
          }
        >
          {t(`cameraScan.problems.${problem}.body`, { origin })}
        </Banner>
      ) : (
        <>
          <div className="relative overflow-hidden rounded-lg border border-border bg-sunken">
            {/* the preview is decorative for screen readers: the hint and the status say what happens */}
            <video
              ref={video}
              aria-label={t('cameraScan.preview')}
              className="aspect-video w-full object-cover"
              muted
              playsInline
              autoPlay
              data-testid="camera-preview"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-[18%] rounded-lg border-2 border-primary/80"
            />
          </div>
          <p className="text-base font-medium text-text">{t('cameraScan.hint')}</p>
        </>
      )}

      {!problem && (cameras.length > 1 || torch.available) ? (
        <div className="flex flex-wrap items-end gap-3">
          {cameras.length > 1 ? (
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
              <label htmlFor="camera-scan-device" className="text-base font-medium">
                {t('cameraScan.camera')}
              </label>
              <Select
                id="camera-scan-device"
                value={deviceId ?? undefined}
                placeholder={cameras[0]?.label || t('cameraScan.cameraNumbered', { number: 1 })}
                onValueChange={(id) => setDeviceId(id)}
                options={cameras.map((choice, index) => ({
                  value: choice.deviceId,
                  label: choice.label || t('cameraScan.cameraNumbered', { number: index + 1 }),
                }))}
              />
            </div>
          ) : null}
          {torch.available ? (
            <Button
              aria-pressed={torch.on}
              onClick={() => {
                const next = !torch.on;
                void setTorch(stream.current, next).then((ok) => {
                  if (ok) setTorchState((current) => ({ ...current, on: next }));
                });
              }}
            >
              {torch.on ? (
                <FlashlightOff aria-hidden className="size-4" />
              ) : (
                <Flashlight aria-hidden className="size-4" />
              )}
              {torch.on ? t('cameraScan.torchOff') : t('cameraScan.torchOn')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div
        role="status"
        aria-live="polite"
        data-testid="camera-scan-status"
        className={cn(
          'min-h-10 rounded-md border p-2 text-base',
          problem
            ? 'sr-only'
            : last
              ? TONE_CLASS[last.tone ?? (last.ok ? 'success' : 'danger')]
              : 'border-border text-muted',
        )}
      >
        {problem
          ? null
          : last
            ? (last.message ?? t('cameraScan.read', { code: last.code }))
            : phase.kind === 'starting'
              ? t('cameraScan.starting')
              : t('cameraScan.scanning')}
      </div>
    </div>
  );
}

function TimingsDisclosure({ timings }: { timings: ScanTimings }) {
  const { t } = useI18n();
  const items = useScanTimings(timings);
  const recent = items.slice(0, 5);
  const problems = items.filter((item) => item.outcome === 'problem').length;
  return (
    <details className="text-sm text-muted" data-testid="camera-scan-timings">
      <summary className="cursor-pointer font-medium text-text">
        {t('cameraScan.timings.summary')}
      </summary>
      <div className="mt-2 flex flex-col gap-1">
        <p>{t('cameraScan.timings.note')}</p>
        {items.length === 0 ? (
          <p>{t('cameraScan.timings.none')}</p>
        ) : (
          <ul className="flex flex-col gap-0.5 font-tag">
            <li>
              {t('cameraScan.timings.recent', {
                count: recent.length,
                list: recent.map((item) => item.ms).join(', '),
              })}
            </li>
            <li>
              {t('cameraScan.timings.median', {
                count: items.length,
                median: median(items.map((item) => item.ms)),
              })}
            </li>
            <li>
              {t('cameraScan.timings.decode', {
                median: median(items.map((item) => item.decodeMs)),
                decoder:
                  items[0]!.decoder === 'native'
                    ? t('cameraScan.timings.native')
                    : t('cameraScan.timings.zxing'),
              })}
            </li>
            {problems > 0 ? <li>{t('cameraScan.timings.problems', { count: problems })}</li> : null}
          </ul>
        )}
      </div>
    </details>
  );
}

/**
 * The "Scan with camera" button and its dialog, for any scan field: `onCode` is the field's own scan
 * handler. Closing the dialog returns focus to the button.
 */
export function CameraScanButton({
  onCode,
  continuous = false,
  className,
  variant = 'secondary',
  ...dialog
}: {
  onCode: CameraScanHandler;
  continuous?: boolean;
  className?: string;
  variant?: ButtonProps['variant'];
} & Pick<CameraScanDialogProps, 'decoderFactory' | 'camera' | 'timings'>) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant={variant}
        className={className}
        onClick={() => setOpen(true)}
      >
        <Camera aria-hidden className="size-4" />
        {t('cameraScan.open')}
      </Button>
      <CameraScanDialog
        open={open}
        onOpenChange={setOpen}
        onCode={onCode}
        continuous={continuous}
        returnFocus={button}
        {...dialog}
      />
    </>
  );
}
