// Native modules the unit tests replace with in-memory or Node equivalents.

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
    state.props = props;
    mockReact.useEffect(
      () => () => {
        state.props = null;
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

jest.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  notificationAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
}));
