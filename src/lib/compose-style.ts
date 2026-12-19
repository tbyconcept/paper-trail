// The sender's last Compose choices on this device (AsyncStorage; local
// storage on web). Rules and format: stationery-core.ts.
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  composeStyleKey,
  DEFAULT_COMPOSE_STYLE,
  mergeComposeStyle,
  parseComposeStyle,
  type ComposeStyle,
} from '@/lib/stationery-core';

export async function loadComposeStyle(userId: string): Promise<ComposeStyle> {
  try {
    return parseComposeStyle(await AsyncStorage.getItem(composeStyleKey(userId)));
  } catch {
    return DEFAULT_COMPOSE_STYLE;
  }
}

// Never throws: remembering is a nicety, not part of sending.
export async function saveComposeStyle(userId: string, style: ComposeStyle): Promise<void> {
  try {
    const key = composeStyleKey(userId);
    await AsyncStorage.setItem(key, mergeComposeStyle(await AsyncStorage.getItem(key), style));
  } catch {
    // Ignore: the next Compose just starts from the defaults.
  }
}
