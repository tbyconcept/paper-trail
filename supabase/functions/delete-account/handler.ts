// delete-account: the request handling, kept free of Deno and Supabase
// imports so it can be unit tested with node --test (handler.test.mjs).
// index.ts wires it to Deno.serve and the admin client.
//
// Rules:
// - POST only (plus the CORS preflight).
// - The user is the one the caller's sign-in token belongs to, checked
//   with the auth server. The request body is never read.
// - Answers are {ok:true} or {ok:false, error:<code>}: never the key, a
//   raw error, the user id or anything else about the user.
// - Nothing is logged.

export type DeleteAccountDeps = {
  // The user id the access token belongs to, or null if the token isn't a
  // valid, current sign-in.
  userIdForToken: (token: string) => Promise<string | null>;
  // Deletes the auth user (the database deletes the rest -- every table
  // references public.users / auth.users with on delete cascade). Throws
  // on failure.
  deleteUser: (userId: string) => Promise<void>;
};

export type DeleteAccountErrorCode =
  | 'method_not_allowed'
  | 'not_signed_in'
  | 'not_configured'
  | 'delete_failed';

// Web clients call from another origin; supabase-js sends these headers.
export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Max-Age': '86400',
};

function reply(status: number, body: { ok: true } | { ok: false; error: DeleteAccountErrorCode }) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

// deps is null when the function's environment is missing its URL or key.
export async function handleDeleteAccount(
  req: Request,
  deps: DeleteAccountDeps | null,
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return reply(405, { ok: false, error: 'method_not_allowed' });
  }
  const token = bearerToken(req);
  if (!token) return reply(401, { ok: false, error: 'not_signed_in' });
  if (!deps) return reply(500, { ok: false, error: 'not_configured' });

  let userId: string | null;
  try {
    userId = await deps.userIdForToken(token);
  } catch {
    userId = null;
  }
  // Also rejects the anon key, which is a valid JWT but no one's sign-in.
  if (!userId) return reply(401, { ok: false, error: 'not_signed_in' });

  try {
    await deps.deleteUser(userId);
  } catch {
    return reply(500, { ok: false, error: 'delete_failed' });
  }
  return reply(200, { ok: true });
}
