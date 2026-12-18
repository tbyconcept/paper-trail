// TODO(read-state): pure logic behind the temporary on-device read markers
// (read-markers.ts). No imports, so `node --test` can run its test without
// the app's bundler (see read-markers-core.test.ts).

export type ReadState = {
  // Message ids that count as read.
  ids: Set<string>;
  // What to write to the store, or null when it is already up to date.
  toStore: string[] | null;
};

function parseStored(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : null;
  } catch {
    return null;
  }
}

// raw: the stored marker list as AsyncStorage returns it (null = no store
// yet on this device). receivedLandedIds: every plane I've received that
// has landed by now.
//
// First launch (no store, or an unreadable one): every plane that has
// already landed is taken as read, so only planes that land after this
// point show as new -- and that baseline is written. Once a store exists,
// even an empty one, it is used as is.
export function resolveReadState(raw: string | null, receivedLandedIds: string[]): ReadState {
  const stored = parseStored(raw);
  if (stored === null) {
    const baseline = [...new Set(receivedLandedIds)];
    return { ids: new Set(baseline), toStore: baseline };
  }
  return { ids: new Set(stored), toStore: null };
}

// Adds one id; null when it was already there (nothing to write).
export function withRead(raw: string | null, messageId: string): string[] | null {
  const stored = parseStored(raw) ?? [];
  if (stored.includes(messageId)) return null;
  return [...stored, messageId];
}
