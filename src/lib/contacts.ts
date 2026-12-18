import { supabase } from '@/lib/supabase';

export type ContactProfile = {
  id: string;
  handle: string | null;
  displayName: string | null;
};

function toContactProfile(row: { id: string; handle: string | null; display_name: string | null }): ContactProfile {
  return { id: row.id, handle: row.handle, displayName: row.display_name };
}

// Accepted contacts only: 'pending' rows are hellos waiting for a reply
// and 'blocked' rows are people you've blocked (see
// 20261219120000_first_contact.sql).
export async function listContacts(userId: string): Promise<ContactProfile[]> {
  const { data: rows, error } = await supabase
    .from('contacts')
    .select('contact_user_id')
    .eq('user_id', userId)
    .eq('status', 'accepted');
  if (error) throw error;

  const ids = (rows ?? []).map((row) => row.contact_user_id);
  if (ids.length === 0) return [];

  // profiles is a view (no FK for PostgREST to embed through), so contacts
  // and their profile fields are fetched in two steps.
  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('id, handle, display_name')
    .in('id', ids);
  if (profilesError) throw profilesError;

  return (profiles ?? []).map(toContactProfile);
}

export async function searchProfilesByHandle(
  query: string,
  excludeUserId: string,
): Promise<ContactProfile[]> {
  const trimmed = query.trim().replace(/^@/, '');
  if (trimmed.length === 0) return [];

  const { data, error } = await supabase
    .from('profiles')
    .select('id, handle, display_name')
    .ilike('handle', `%${trimmed}%`)
    .neq('id', excludeUserId)
    .limit(20);
  if (error) throw error;

  return (data ?? []).map(toContactProfile);
}

export class ContactBlockedError extends Error {
  constructor() {
    super('You’ve blocked this person. Unblock them to add them.');
    this.name = 'ContactBlockedError';
  }
}

// Contacts are written only by server functions now (clients can read
// their own rows but not write them). add_contact is a no-op for someone
// already added, and accepts a hello that's waiting from them.
export async function addContact(contactUserId: string): Promise<void> {
  const { error } = await supabase.rpc('add_contact', { p_user_id: contactUserId });
  if (error) {
    if (error.message.includes('BLOCKED')) throw new ContactBlockedError();
    throw error;
  }
}
