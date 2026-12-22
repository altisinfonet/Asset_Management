// Native modules the unit tests replace with in-memory or Node equivalents.

// The phone's language and region (0.8.0, src/i18n): fixed to English (India), so dates read `18 Dec 2026`
// whatever the locale of the machine running the tests. A test of the i18n system sets its own.
require('./src/i18n/locale').setDeviceLocalesForTests(['en-IN']);

jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    __store: store,
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    setItemAsync: jest.fn(async (key, value) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key) => {
      store.delete(key);
    }),
  };
});

jest.mock('expo-crypto', () => {
  const mockNodeCrypto = require('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    CryptoEncoding: { BASE64: 'base64', HEX: 'hex' },
    getRandomBytes: (n) => new Uint8Array(mockNodeCrypto.randomBytes(n)),
    randomUUID: () => mockNodeCrypto.randomUUID(),
    digestStringAsync: async (_alg, data, opts) =>
      mockNodeCrypto
        .createHash('sha256')
        .update(data)
        .digest(opts && opts.encoding === 'hex' ? 'hex' : 'base64'),
  };
});

jest.mock('expo-device', () => ({ deviceName: 'Test Phone', modelName: 'Pixel' }));

// The camera of Expo Go (expo-camera): a stand-in a test drives. `__camera.permission` is what the
// permission hook answers; `__camera.scan(data)` "shows" a code to the mounted CameraView (as its
// onBarcodeScanned would fire; false when no camera is scanning); `__camera.props` are the
// CameraView's last props (torch, barcode types).
jest.mock('expo-camera', () => {
  const state = {
    permission: { granted: true, canAskAgain: true, status: 'granted', expires: 'never' },
    props: null,
    scan(data) {
      if (!state.props || !state.props.onBarcodeScanned) return false;
      state.props.onBarcodeScanned({ data, type: 'qr' });
      return true;
    },
  };
  const mockReact = require('react');
  function CameraView(props) {
    // The latest mounted camera is the one that scans (a screen may swap one camera for another).
    const id = mockReact.useRef({}).current;
    state.props = props;
    state.owner = id;
    mockReact.useEffect(
      () => () => {
        if (state.owner === id) state.props = null;
      },
      [],
    );
    return null;
  }
  return {
    __camera: state,
    CameraView,
    useCameraPermissions: () => [
      state.permission,
      jest.fn(async () => state.permission),
      jest.fn(async () => state.permission),
    ],
  };
});

// expo-file-system (the retry queue and its photos): an in-memory file tree. `__fs.files` maps a uri to
// its text; `__fs.uploads` records each native upload (url, method, headers, file); `__fs.upload` is
// what the next upload answers (a status, or an Error to throw).
jest.mock('expo-file-system', () => {
  const files = new Map();
  const state = { files, uploads: [], upload: { status: 200 } };
  const join = (parts) =>
    parts
      .map((p) => (typeof p === 'string' ? p : p.uri))
      .join('/')
      .replace(/([^:/])\/{2,}/g, '$1/');
  class Directory {
    constructor(...parts) {
      this.uri = join(parts);
    }
    get exists() {
      return (
        [...files.keys()].some((k) => k.startsWith(`${this.uri}/`)) || state.dirs?.has(this.uri)
      );
    }
    create() {
      state.dirs = state.dirs ?? new Set();
      state.dirs.add(this.uri);
    }
    delete() {
      for (const k of [...files.keys()]) if (k.startsWith(`${this.uri}/`)) files.delete(k);
      state.dirs?.delete(this.uri);
    }
  }
  class File {
    constructor(...parts) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.has(this.uri) ? String(files.get(this.uri)).length : 0;
    }
    create() {
      files.set(this.uri, '');
    }
    delete() {
      files.delete(this.uri);
    }
    async text() {
      return String(files.get(this.uri) ?? '');
    }
    async write(text) {
      files.set(this.uri, text);
    }
    async move(target) {
      files.set(target.uri, files.get(this.uri));
      files.delete(this.uri);
      this.uri = target.uri;
    }
    moveSync(target) {
      files.set(target.uri, files.get(this.uri) ?? 'jpeg-bytes');
      files.delete(this.uri);
      this.uri = target.uri;
    }
    async upload(url, options) {
      state.uploads.push({ url, file: this.uri, ...options });
      const next = state.upload;
      if (next instanceof Error) throw next;
      options?.onProgress?.({ bytesSent: 1, totalBytes: 2 });
      options?.onProgress?.({ bytesSent: 2, totalBytes: 2 });
      return { status: next.status, body: '', headers: {} };
    }
  }
  return { __fs: state, File, Directory, Paths: { document: new Directory('file:///doc') } };
});

jest.mock('expo-network', () => {
  const listeners = new Set();
  return {
    __network: {
      emit(state) {
        for (const l of listeners) l(state);
      },
    },
    addNetworkStateListener: (l) => {
      listeners.add(l);
      return { remove: () => listeners.delete(l) };
    },
    getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
  };
});

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
  ImageManipulator: {
    manipulate: (uri) => {
      const ctx = {
        resized: null,
        resize(size) {
          ctx.resized = size;
          return ctx;
        },
        async renderAsync() {
          return {
            width: ctx.resized?.width ?? 1200,
            height: ctx.resized?.height ?? 900,
            async saveAsync(opts) {
              const require_ = jest.requireMock('expo-file-system');
              const out = `file:///cache/manipulated-${Math.random().toString(36).slice(2)}.jpg`;
              require_.__fs.files.set(out, 'x'.repeat(300));
              return { uri: out, width: ctx.resized?.width ?? 1200, height: 900, opts, from: uri };
            },
          };
        },
      };
      return ctx;
    },
  },
}));

jest.mock('expo-image-picker', () => ({
  __picker: { result: { canceled: true, assets: null } },
  launchImageLibraryAsync: jest.fn(
    async () => jest.requireMock('expo-image-picker').__picker.result,
  ),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));

jest.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  notificationAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
}));

// The native splash (expo-splash-screen): the calls are recorded (jest.fn), nothing is shown.
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hideAsync: jest.fn(async () => undefined),
  hide: jest.fn(),
  setOptions: jest.fn(),
}));

// expo-notifications (M6-MOBL-03, ED-95): loaded lazily by src/lib/push-native.ts; a stand-in that never touches a
// phone. `__notifications.permission` is what the permission calls answer; `__notifications.token` the push token.
jest.mock('expo-notifications', () => {
  const state = {
    permission: { granted: false, canAskAgain: true, status: 'undetermined' },
    token: null,
    listeners: [],
  };
  return {
    __notifications: state,
    AndroidImportance: { DEFAULT: 3, HIGH: 4, MAX: 5 },
    setNotificationHandler: jest.fn(),
    getPermissionsAsync: jest.fn(async () => state.permission),
    requestPermissionsAsync: jest.fn(async () => state.permission),
    setNotificationChannelAsync: jest.fn(async () => null),
    getExpoPushTokenAsync: jest.fn(async () => ({ type: 'expo', data: state.token })),
    addNotificationResponseReceivedListener: jest.fn((listener) => {
      state.listeners.push(listener);
      return { remove: () => (state.listeners = state.listeners.filter((l) => l !== listener)) };
    }),
    getLastNotificationResponseAsync: jest.fn(async () => null),
    clearLastNotificationResponse: jest.fn(),
  };
});

// The system's browser window for sign-ins (expo-web-browser, ED-105): a test passes its own `openAuthSession`; this
// stand-in answers "closed by the person".
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(async () => ({ type: 'cancel' })),
}));
