// Groups Inbox messages and contacts into the "Pigeonholes" wall: one cubby
// per person.
import type { ContactProfile } from '@/lib/contacts';
import { hasLanded, lastActivityMs, type InboxEntry } from '@/lib/messages';

export type Pigeonhole = {
  person: { id: string; handle: string | null; displayName: string | null };
  // Received planes that have landed and aren't marked read yet.
  unread: number;
  // The folds of the (up to) two newest of those, newest first: the planes
  // poking out of the cubby.
  unreadFolds: string[];
  // Newest plane activity with this person; 0 for a contact with no planes.
  lastActivity: number;
};

export function personLabel(person: { handle: string | null; displayName: string | null }): string {
  return person.displayName ?? (person.handle ? `@${person.handle}` : '…');
}

export function buildPigeonholes(
  entries: InboxEntry[],
  contacts: ContactProfile[],
  readIds: Set<string>,
  now: number,
): Pigeonhole[] {
  const byId = new Map<string, Pigeonhole>();
  // Unread planes per person, to pick the newest two folds.
  const unreadByPerson = new Map<string, InboxEntry['message'][]>();

  for (const { message, direction, otherParty } of entries) {
    let hole = byId.get(otherParty.id);
    if (!hole) {
      hole = { person: otherParty, unread: 0, unreadFolds: [], lastActivity: 0 };
      byId.set(otherParty.id, hole);
    }
    hole.lastActivity = Math.max(hole.lastActivity, lastActivityMs(message));
    if (direction === 'received' && hasLanded(message, now) && !readIds.has(message.id)) {
      hole.unread += 1;
      unreadByPerson.set(otherParty.id, [...(unreadByPerson.get(otherParty.id) ?? []), message]);
    }
  }
  for (const [personId, unread] of unreadByPerson) {
    byId.get(personId)!.unreadFolds = unread
      .sort((a, b) => lastActivityMs(b) - lastActivityMs(a))
      .slice(0, 2)
      .map((m) => m.fold);
  }

  // Contacts with no planes yet still get a cubby.
  for (const contact of contacts) {
    if (!byId.has(contact.id)) {
      byId.set(contact.id, { person: contact, unread: 0, unreadFolds: [], lastActivity: 0 });
    }
  }

  // Unread first, then most recent activity; names break ties so the order
  // is stable for contacts with no planes.
  return [...byId.values()].sort(
    (a, b) =>
      Number(b.unread > 0) - Number(a.unread > 0) ||
      b.lastActivity - a.lastActivity ||
      personLabel(a.person).localeCompare(personLabel(b.person)),
  );
}
