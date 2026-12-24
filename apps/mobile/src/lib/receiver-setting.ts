import type { ReceiverSetting } from './custody';
import { KEYS, type KeyValueStore } from './storage';

/**
 * ED-109: the organisation's "ask the receiver" setting as the phone last read it, for a custody sheet
 * that cannot read it (offline). Only for the current sign-in: the session removes it on sign-out and on
 * a switch of organisation.
 */
export async function rememberReceiverSetting(
  store: KeyValueStore,
  setting: ReceiverSetting | null,
): Promise<void> {
  try {
    if (setting) await store.set(KEYS.receiverSetting, JSON.stringify(setting));
    else await store.remove(KEYS.receiverSetting);
  } catch {
    // not kept: a later offline sheet shows the hint instead
  }
}

export async function rememberedReceiverSetting(
  store: KeyValueStore,
): Promise<ReceiverSetting | null> {
  try {
    const raw = await store.get(KEYS.receiverSetting);
    const value = raw ? (JSON.parse(raw) as ReceiverSetting) : null;
    return value && Array.isArray(value.category_ids) ? value : null;
  } catch {
    return null;
  }
}
