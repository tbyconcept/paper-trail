// Settings data: today's free planes, the blocked list, the display name.
// Everything here uses what the client can already read or call -- no
// new server functions.
import {
  appKeysForUser,
  deleteAccountFailureFromCode,
  serverDayKey,
  planesToday,
  type DeleteAccountFailure,
  type PlanesToday,
  type SendLimitRow,
} from '@/lib/settings-core';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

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

export class DeleteAccountError extends Error {
  constructor(readonly failure: DeleteAccountFailure) {
    super('Could not delete the account');
    this.name = 'DeleteAccountError';
  }
}

// Deletes the signed-in user's account through the delete-account Edge
// Function (supabase/functions/delete-account), which works out who to
// delete from this session's token -- nothing else is sent. On success,
// clears what this device keeps for the user (the app's own AsyncStorage
// keys, e.g. the read markers, then the saved sign-in); the auth listener
// then drops the in-memory profile and sends the app to Welcome.
//
// dryRun (DEV-ONLY onboarding replay): never calls the function and
// changes nothing; returns 'dry_run'. Throws DeleteAccountError.
export async function deleteMyAccount(
  userId: string,
  { dryRun }: { dryRun: boolean },
): Promise<'deleted' | 'dry_run'> {
  if (dryRun) return 'dry_run';
  const { data, error } = await supabase.functions.invoke<{ ok: boolean }>('delete-account', {
    method: 'POST',
  });
  if (error) {
    if (error instanceof FunctionsFetchError) throw new DeleteAccountError('network');
    if (error instanceof FunctionsHttpError) {
      let code: unknown;
      try {
        code = ((await (error.context as Response).json()) as { error?: unknown }).error;
      } catch {
        code = undefined;
      }
      throw new DeleteAccountError(deleteAccountFailureFromCode(code));
    }
    throw new DeleteAccountError('unknown');
  }
  if (!data?.ok) throw new DeleteAccountError('unknown');

  await forgetLocalData(userId).catch(() => {});
  // The server session is gone with the user, so only clear this device
  // (removes the saved sign-in from storage).
  await supabase.auth.signOut({ scope: 'local' });
  return 'deleted';
}

async function forgetLocalData(userId: string): Promise<void> {
  const keys = appKeysForUser(await AsyncStorage.getAllKeys(), userId);
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
