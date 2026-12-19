// Supabase Edge Function: delete-account. Deletes the CALLER's account.
//
// The caller is whoever the Authorization bearer token signs in (checked
// with the auth server); nothing in the request body is read. Deleting the
// auth user with the admin API removes everything else through the
// database's on-delete-cascade foreign keys: profile, home city, daily
// send counts, dev_testers row, contacts both ways, planes sent and
// received (with routes, flight events and holds) and purchases --
// see supabase/tests/delete_account_tests.sql.
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come from the function's
// built-in environment; the key never leaves this function.
// Deploy: supabase functions deploy delete-account  (JWT verification on,
// the default).
import { createClient } from 'npm:@supabase/supabase-js@2.120.1';

import { handleDeleteAccount, type DeleteAccountDeps } from './handler.ts';

function adminDeps(): DeleteAccountDeps | null {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return null;
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    userIdForToken: async (token) => {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    deleteUser: async (userId) => {
      // Hard delete (not soft): the cascade removes the user's data.
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw new Error('delete failed');
    },
  };
}

Deno.serve((req) => handleDeleteAccount(req, adminDeps()));
