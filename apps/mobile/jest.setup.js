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
