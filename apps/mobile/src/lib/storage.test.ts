import * as SecureStore from 'expo-secure-store';
import { deviceId, KEYS, secureStore, ServerStore, TokenStore } from './storage';

describe('secure storage', () => {
  it('keeps tokens in expo-secure-store, readable only on this device while unlocked', async () => {
    const tokens = new TokenStore();
    await tokens.save({ access: 'atm_x', accessExpiresAt: 1, refresh: 'atr_x', sessionId: 's' });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      KEYS.tokens,
      expect.stringContaining('atr_x'),
      { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
    );
    expect(await tokens.load()).toMatchObject({ access: 'atm_x', refresh: 'atr_x' });
    await tokens.clear();
    expect(await tokens.load()).toBeNull();
  });

  it('drops a corrupted entry instead of crashing', async () => {
    await secureStore.set(KEYS.server, '{not json');
    expect(await new ServerStore().load()).toBeNull();
    expect(await secureStore.get(KEYS.server)).toBeNull();
  });

  it('makes the device id once and keeps it', async () => {
    await secureStore.remove(KEYS.deviceId);
    let n = 0;
    const random = () => `id-${++n}-0000`;
    const first = await deviceId(secureStore, random);
    const second = await deviceId(secureStore, random);
    expect(first).toBe('app-id-1-0000');
    expect(second).toBe(first);
  });
});
