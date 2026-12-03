/**
 * English messages of web camera scanning (M3-WEB-01, ED-57): the "Scan with camera" button, the camera
 * dialog, its problems in plain words, and the scan timings kept for the native-vs-web comparison.
 */
export const cameraScanMessages = {
  cameraScan: {
    open: 'Scan with camera',
    title: 'Scan with camera',
    descriptionOnce: 'The code is read as soon as it is in view, then this window closes.',
    descriptionContinuous:
      'Hold each label in view in turn. Every code is read once; the same label again only after a moment.',
    hint: 'Point the camera at the label',
    preview: 'Camera preview',
    starting: 'Starting the camera',
    scanning: 'Looking for a code',
    read: 'Read {code}.',
    camera: 'Camera',
    cameraNumbered: 'Camera {number}',
    torchOn: 'Turn the light on',
    torchOff: 'Turn the light off',
    problems: {
      insecure: {
        title: 'The camera needs a secure address',
        body: 'Browsers only offer the camera on https:// addresses and on http://localhost. This page is open at {origin}, so the browser will not allow it. On a phone, use the Asset Tracker app (or open the web app over https). On this computer, open the web app at http://localhost instead.',
      },
      denied: {
        title: 'Camera access is blocked',
        body: 'Allow the camera for this site (the camera icon in the address bar, or the site settings of your browser), then choose Try again. You can always type the tag or use a USB scanner instead.',
      },
      'no-camera': {
        title: 'No camera found',
        body: 'Connect a camera and choose Try again, or type the tag or use a USB scanner instead.',
      },
      busy: {
        title: 'The camera is in use',
        body: 'Another app or browser tab is using the camera. Close it and choose Try again.',
      },
      unsupported: {
        title: 'This browser cannot scan with the camera',
        body: 'Use a current version of Chrome, Edge, Safari or Firefox, or the Asset Tracker app on a phone. You can still type the tag or use a USB scanner.',
      },
      failed: {
        title: 'The camera could not start',
        body: 'Choose Try again. If it keeps failing, type the tag or use a USB scanner instead.',
      },
    },
    timings: {
      summary: 'Scan timings',
      note: 'Time from reading a code to its result on screen, for the last camera scans in this browser tab (at most 20). Kept on this device only and never sent.',
      none: 'No camera scans yet.',
      recent: 'Last {count}: {list} ms',
      median: 'Median of {count}: {median} ms',
      decode: 'Decoding a frame: median {median} ms with {decoder}',
      native: "the browser's own detector",
      zxing: 'ZXing (WebAssembly)',
      problems: 'Not found or refused: {count}',
    },
  },
} as const;
