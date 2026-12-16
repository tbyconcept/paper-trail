// ============================================================================
// DEV-ONLY / TEMPORARY -- remove in build step 8 (real purchase flow).
// grep tag: DEV-ONLY(send-limit)
// ============================================================================
//
// Lets an allowlisted developer account reset today's free-send count so
// testing doesn't dead-end at the Shop screen. Server side is
// public.dev_reset_send_limit() -- see
// supabase/migrations/20261216120000_dev_reset_send_limit.sql, which also
// explains why it refuses any account not in public.dev_testers.
//
// Callers must only render UI for this behind `__DEV__` (false in release
// builds), so the button never exists in a shipped app.

import { supabase } from '@/lib/supabase';

export async function devResetSendLimit(): Promise<void> {
  if (!__DEV__) {
    throw new Error('devResetSendLimit is dev-only');
  }
  const { error } = await supabase.rpc('dev_reset_send_limit');
  if (error) {
    if (error.message.includes('DEV_ONLY')) {
      throw new Error(
        'This account is not in public.dev_testers — add it in the Supabase SQL editor first.',
      );
    }
    throw error;
  }
}
