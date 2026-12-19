// TODO(read-state): temporary, on-device read markers for received planes.
//
// The database has no read state for messages yet, and D2 is UI only (no
// migrations), so "unread" is tracked here instead: a set of message ids per
// signed-in user, in AsyncStorage (localStorage on web). It is per device --
// a plane read on one phone still shows unread on another -- and it is lost
// if the app's storage is cleared. The first time it runs on a device it
// marks every plane that has already landed as read (see
// read-markers-core.ts), so only planes landing after that show as new.
// Replace with a server-side read marker (e.g. messages.read_at set by an
// RPC the recipient calls) and delete this file and read-markers-core.ts.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { hasLanded, type InboxEntry } from '@/lib/messages';
import { resolveReadState, withRead } from '@/lib/read-markers-core';

const keyFor = (userId: string) => `paper-trail:read-messages:v1:${userId}`;

// entries: all of this user's planes (listInboxMessages), so a first launch
// can take the baseline from them.
export async function loadReadMessageIds(
  userId: string,
  entries: InboxEntry[],
  now: number,
): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    const receivedLanded = entries
      .filter((entry) => entry.direction === 'received' && hasLanded(entry.message, now))
      .map((entry) => entry.message.id);
    const state = resolveReadState(raw, receivedLanded);
    if (state.toStore) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(state.toStore));
    return state.ids;
  } catch {
    // Storage unavailable: planes show as unread rather than not at all.
    return new Set();
  }
}

// Call after loadReadMessageIds has run for this user (both screens do), so
// the first-launch baseline is already in place.
export async function markMessageRead(userId: string, messageId: string): Promise<void> {
  const next = withRead(await AsyncStorage.getItem(keyFor(userId)), messageId);
  if (next) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(next));
}

// Forget this device's read markers for a user (after deleting the account).
export async function forgetReadMarkers(userId: string): Promise<void> {
  await AsyncStorage.removeItem(keyFor(userId));
}
