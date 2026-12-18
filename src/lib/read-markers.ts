// TODO(read-state): temporary, on-device read markers for received planes.
//
// The database has no read state for messages yet, and D2 is UI only (no
// migrations), so "unread" is tracked here instead: a set of message ids per
// signed-in user, in AsyncStorage (localStorage on web). It is per device --
// a plane read on one phone still shows unread on another -- and it is lost
// if the app's storage is cleared. Replace with a server-side read marker
// (e.g. messages.read_at set by an RPC the recipient calls) and delete this
// file.
import AsyncStorage from '@react-native-async-storage/async-storage';

const keyFor = (userId: string) => `paper-trail:read-messages:v1:${userId}`;

export async function loadReadMessageIds(userId: string): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
    );
  } catch {
    // A broken or unreadable marker list only means planes show as unread.
    return new Set();
  }
}

export async function markMessageRead(userId: string, messageId: string): Promise<void> {
  const ids = await loadReadMessageIds(userId);
  if (ids.has(messageId)) return;
  ids.add(messageId);
  await AsyncStorage.setItem(keyFor(userId), JSON.stringify([...ids]));
}
