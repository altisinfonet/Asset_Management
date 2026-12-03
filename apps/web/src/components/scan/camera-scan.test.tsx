import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ScanTimings } from '@/lib/scan/camera/timings';
import { expectNoA11yViolations } from '@/test/axe';
import { fakeCamera, fakeDecoder, readyVideo } from '@/test/camera';
import { resetRouter } from '@/test/navigation';
import { CameraScanButton, CameraScanDialog, type CameraScanDialogProps } from './camera-scan';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

let undoVideo: () => void;
beforeEach(() => {
  resetRouter();
  undoVideo = readyVideo();
});
afterEach(() => undoVideo());

function Harness(
  props: Omit<CameraScanDialogProps, 'open' | 'onOpenChange'> & { start?: boolean },
) {
  const { start = true, ...rest } = props;
  const [open, setOpen] = useState(start);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open camera
      </button>
      <span data-testid="open-state">{open ? 'open' : 'closed'}</span>
      <CameraScanDialog open={open} onOpenChange={setOpen} {...rest} />
    </>
  );
}

function renderDialog(props: Partial<CameraScanDialogProps> & { start?: boolean } = {}) {
  const camera = props.camera ?? fakeCamera().env;
  const decoder = fakeDecoder();
  const timings = props.timings ?? new ScanTimings(() => undefined);
  const onCode = props.onCode ?? vi.fn(async () => ({ ok: true }));
  const view = render(
    <I18nProvider>
      <Harness
        camera={camera}
        decoderFactory={props.decoderFactory ?? decoder.factory}
        timings={timings}
        onCode={onCode}
        continuous={props.continuous}
        start={props.start}
      />
    </I18nProvider>,
  );
  return { ...view, decoder, timings, onCode };
}

const dialog = () => screen.getByRole('dialog', { name: 'Scan with camera' });
const phase = () => screen.getByTestId('camera-session').getAttribute('data-phase');

describe('camera dialog: problems in plain words', () => {
  it('insecure page: says why (https or localhost) and never asks for the camera', async () => {
    const camera = fakeCamera({ secure: false });
    renderDialog({ camera: camera.env });
    const banner = await within(dialog()).findByText('The camera needs a secure address');
    expect(banner).toBeVisible();
    expect(dialog()).toHaveTextContent('http://localhost');
    expect(dialog()).toHaveTextContent('Asset Tracker app');
    expect(dialog()).toHaveTextContent(window.location.origin);
    expect(camera.getUserMedia).not.toHaveBeenCalled();
    expect(within(dialog()).queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('permission denied, then allowed after Try again', async () => {
    const camera = fakeCamera({ fail: 'NotAllowedError' });
    const user = userEvent.setup();
    renderDialog({ camera: camera.env });
    expect(await within(dialog()).findByText('Camera access is blocked')).toBeVisible();
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    camera.getUserMedia.mockImplementationOnce(async () =>
      fakeCamera().env.mediaDevices!.getUserMedia({}),
    );
    await user.click(within(dialog()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(phase()).toBe('scanning'));
    expect(within(dialog()).getByText('Point the camera at the label')).toBeVisible();
  });

  it('no camera connected', async () => {
    renderDialog({ camera: fakeCamera({ fail: 'NotFoundError' }).env });
    expect(await within(dialog()).findByText('No camera found')).toBeVisible();
  });

  it('camera used by another app', async () => {
    renderDialog({ camera: fakeCamera({ fail: 'NotReadableError' }).env });
    expect(await within(dialog()).findByText('The camera is in use')).toBeVisible();
  });

  it('no camera API in the browser: unsupported', async () => {
    renderDialog({ camera: { isSecureContext: true } });
    expect(
      await within(dialog()).findByText('This browser cannot scan with the camera'),
    ).toBeVisible();
  });

  it('no decoder could be loaded: unsupported, and the camera is released', async () => {
    const camera = fakeCamera();
    renderDialog({
      camera: camera.env,
      decoderFactory: vi.fn(async () => {
        throw new Error('chunk failed');
      }),
    });
    expect(
      await within(dialog()).findByText('This browser cannot scan with the camera'),
    ).toBeVisible();
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();
  });
});

describe('camera dialog: reading', () => {
  it('shows the preview, the hint and the status; no axe violations', async () => {
    renderDialog();
    await waitFor(() => expect(phase()).toBe('scanning'));
    expect(screen.getByTestId('camera-preview')).toBeInTheDocument();
    expect(within(dialog()).getByText('Point the camera at the label')).toBeVisible();
    expect(screen.getByTestId('camera-scan-status')).toHaveTextContent('Looking for a code');
    await expectNoA11yViolations(document.body);
  });

  it('single read: the code goes to the handler once, the camera stops and the dialog closes', async () => {
    const camera = fakeCamera();
    const view = renderDialog({ camera: camera.env });
    await waitFor(() => expect(phase()).toBe('scanning'));
    view.decoder.state.sees = 'AT-0042';
    await waitFor(() => expect(view.onCode).toHaveBeenCalledWith('AT-0042'));
    expect(screen.getByTestId('open-state')).toHaveTextContent('closed');
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(view.onCode).toHaveBeenCalledTimes(1);
    // the time from read to result is kept (memory only) with the decoder that read it
    await waitFor(() => expect(view.timings.list()).toHaveLength(1));
    expect(view.timings.list()[0]).toMatchObject({ decoder: 'native', outcome: 'ok' });
  });

  it('continuous: the same label in view counts once, the next label at once; results are shown', async () => {
    const onCode = vi.fn(async (code: string) =>
      code === 'NOPE'
        ? { ok: false, message: 'No asset matches "NOPE".' }
        : { ok: true, message: `Found ${code}.` },
    );
    const view = renderDialog({ continuous: true, onCode });
    await waitFor(() => expect(phase()).toBe('scanning'));
    view.decoder.state.sees = 'AT-0001';
    await waitFor(() =>
      expect(screen.getByTestId('camera-scan-status')).toHaveTextContent('Found AT-0001.'),
    );
    // still in view for several frames: not sent again
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(view.decoder.detect.mock.calls.length).toBeGreaterThan(2);
    view.decoder.state.sees = 'NOPE';
    await waitFor(() =>
      expect(screen.getByTestId('camera-scan-status')).toHaveTextContent(
        'No asset matches "NOPE".',
      ),
    );
    expect(screen.getByTestId('open-state')).toHaveTextContent('open');
    expect(onCode.mock.calls.map(([code]) => code)).toEqual(['AT-0001', 'NOPE']);
    await waitFor(() => expect(view.timings.list()).toHaveLength(2));
    expect(view.timings.list()[0]!.outcome).toBe('problem');
  });

  it('Close and Escape stop the camera', async () => {
    const user = userEvent.setup();
    const camera = fakeCamera();
    renderDialog({ camera: camera.env });
    await waitFor(() => expect(phase()).toBe('scanning'));
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('open-state')).toHaveTextContent('closed');
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'open camera' }));
    await waitFor(() => expect(camera.tracks).toHaveLength(2));
    await user.click(within(dialog()).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(camera.tracks[1]!.stop).toHaveBeenCalled();
  });

  it('unmounting the screen stops the camera', async () => {
    const camera = fakeCamera();
    const view = renderDialog({ camera: camera.env });
    await waitFor(() => expect(camera.tracks).toHaveLength(1));
    view.unmount();
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();
  });

  it('a page change closes the dialog and stops the camera', async () => {
    const camera = fakeCamera();
    const view = renderDialog({ camera: camera.env });
    await waitFor(() => expect(phase()).toBe('scanning'));
    window.history.pushState({}, '', '/assets/');
    view.rerender(
      <I18nProvider>
        <Harness camera={camera.env} decoderFactory={view.decoder.factory} onCode={view.onCode} />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('open-state')).toHaveTextContent('closed'));
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();
  });

  it('a camera opened after the dialog closed is stopped at once', async () => {
    let resolve: (stream: MediaStream) => void = () => undefined;
    const camera = fakeCamera();
    const pending = vi.fn(
      () =>
        new Promise<MediaStream>((r) => {
          resolve = r;
        }),
    );
    const env = {
      ...camera.env,
      mediaDevices: { ...camera.env.mediaDevices!, getUserMedia: pending },
    };
    const user = userEvent.setup();
    renderDialog({ camera: env });
    await waitFor(() => expect(pending).toHaveBeenCalled());
    await user.keyboard('{Escape}');
    const late = await camera.env.mediaDevices!.getUserMedia({});
    await act(async () => resolve(late));
    expect(camera.tracks[0]!.stop).toHaveBeenCalled();
  });
});

describe('camera dialog: controls', () => {
  it('no torch and no switcher with one plain camera', async () => {
    renderDialog();
    await waitFor(() => expect(phase()).toBe('scanning'));
    expect(within(dialog()).queryByRole('button', { name: 'Turn the light on' })).toBeNull();
    expect(within(dialog()).queryByLabelText('Camera')).toBeNull();
  });

  it('a torch toggle where the camera has one, and a switcher with two cameras', async () => {
    const user = userEvent.setup();
    const camera = fakeCamera({
      torch: true,
      devices: [
        { deviceId: 'front', label: 'Front camera' },
        { deviceId: 'back', label: 'Back camera' },
      ],
    });
    renderDialog({ camera: camera.env });
    const torch = await within(dialog()).findByRole('button', { name: 'Turn the light on' });
    expect(torch).toHaveAttribute('aria-pressed', 'false');
    await user.click(torch);
    expect(camera.tracks[0]!.applyConstraints).toHaveBeenCalledWith({
      advanced: [{ torch: true }],
    });
    expect(
      await within(dialog()).findByRole('button', { name: 'Turn the light off' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog()).getByLabelText('Camera')).toBeVisible();
  });

  it('the timings disclosure says nothing is sent, and summarises the scans', async () => {
    const timings = new ScanTimings(() => undefined);
    timings.record({ ms: 300, decodeMs: 40, decoder: 'zxing', outcome: 'ok' });
    timings.record({ ms: 500, decodeMs: 60, decoder: 'zxing', outcome: 'problem' });
    renderDialog({ timings });
    const details = screen.getByTestId('camera-scan-timings');
    expect(details).toHaveTextContent('never sent');
    expect(details).toHaveTextContent('Last 2: 500, 300 ms');
    expect(details).toHaveTextContent('Median of 2: 400 ms');
    expect(details).toHaveTextContent('median 50 ms with ZXing (WebAssembly)');
    expect(details).toHaveTextContent('Not found or refused: 1');
  });
});

describe('CameraScanButton', () => {
  it('opens the dialog from a labelled button, and Escape gives focus back to it', async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <CameraScanButton
          onCode={vi.fn()}
          camera={fakeCamera().env}
          decoderFactory={fakeDecoder().factory}
        />
      </I18nProvider>,
    );
    const button = screen.getByRole('button', { name: 'Scan with camera' });
    await user.click(button);
    expect(await screen.findByRole('dialog', { name: 'Scan with camera' })).toBeVisible();
    await waitFor(() => expect(phase()).toBe('scanning'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
  });
});
