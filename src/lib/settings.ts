// Settings data: today's free planes, the blocked list, the display name.
// Everything here uses what the client can already read or call -- no
// new server functions.
import {
  serverDayKey,
  planesToday,
  type PlanesToday,
  type SendLimitRow,
} from '@/lib/settings-core';
import { supabase } from '@/lib/supabase';

// The caller's own send_limits row for today (RLS: "users can view their
// own send limits"). send_message keys the row on the database's
// current_date, so "today" is the UTC day (see serverDayKey).
export async function fetchPlanesToday(userId: string, now = new Date()): Promise<PlanesToday> {
  const today = serverDayKey(now);
  const { data, error } = await supabase
    .from('send_limits')
    .select('date, free_sends_used, free_sends_cap')
    .eq('user_id', userId)
    .eq('date', today);
  if (error) throw error;
  return planesToday((data ?? []) as SendLimitRow[], today);
}

export type BlockedPerson = {
  userId: string;
  handle: string | null;
  displayName: string | null;
  blockedAt: string;
};

// list_blocked(): newest block first.
export async function listBlocked(): Promise<BlockedPerson[]> {
  const { data, error } = await supabase.rpc('list_blocked');
  if (error) throw error;
  return (
    (data ?? []) as {
      user_id: string;
      handle: string | null;
      display_name: string | null;
      blocked_at: string;
    }[]
  ).map((row) => ({
    userId: row.user_id,
    handle: row.handle,
    displayName: row.display_name,
    blockedAt: row.blocked_at,
  }));
}

// unblock_contact(): removes the block entirely, so their next plane
// arrives as a new hello. Planes sent while blocked stay undelivered.
export async function unblockUser(userId: string): Promise<void> {
  const { error } = await supabase.rpc('unblock_contact', { p_user_id: userId });
  if (error) throw error;
}

// The same direct update onboarding uses (users: UPDATE policy "users can
// update own profile" + the column grant on display_name).
export async function saveDisplayName(userId: string, displayName: string): Promise<void> {
  const { error } = await supabase
    .from('users')
    .update({ display_name: displayName.trim() })
    .eq('id', userId);
  if (error) throw error;
}
