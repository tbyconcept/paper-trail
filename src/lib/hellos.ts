// "New hello" planes: the first plane from someone you haven't accepted.
// The server holds the plane itself (20261219120000_first_contact.sql);
// list_hellos() returns only who sent it and when it lands -- never the
// message, its id or any location -- so there is nothing here to read
// before Accept.
import { supabase } from '@/lib/supabase';

export type Hello = {
  senderId: string;
  handle: string | null;
  displayName: string | null;
  departedAt: string;
  arrivesAt: string;
};

export async function listHellos(): Promise<Hello[]> {
  const { data, error } = await supabase.rpc('list_hellos');
  if (error) throw error;
  return (
    (data ?? []) as {
      sender_id: string;
      handle: string | null;
      display_name: string | null;
      departed_at: string;
      arrives_at: string;
    }[]
  ).map((row) => ({
    senderId: row.sender_id,
    handle: row.handle,
    displayName: row.display_name,
    departedAt: row.departed_at,
    arrivesAt: row.arrives_at,
  }));
}

// The sender becomes an accepted contact and their plane is delivered.
export async function acceptHello(senderId: string): Promise<void> {
  const { error } = await supabase.rpc('accept_contact', { p_user_id: senderId });
  if (error) throw error;
}

// Their plane never reaches you, now or later. They aren't told.
export async function blockUser(userId: string): Promise<void> {
  const { error } = await supabase.rpc('block_contact', { p_user_id: userId });
  if (error) throw error;
}
