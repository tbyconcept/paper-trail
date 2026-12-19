// Pure logic for the Settings screens (no React, no Supabase), so it can be
// unit tested with node --test (settings-core.test.mjs).

// The free daily planes. send_limits.free_sends_cap defaults to 3; a day
// with no row yet means no plane sent that day.
export const FREE_PLANES_PER_DAY = 3;

export const DISPLAY_NAME_MAX_LENGTH = 50;

// send_message counts each send against the row for the database's
// current_date. Supabase databases run in UTC, so "today" for the count is
// the UTC calendar day -- not the user's local day.
export function serverDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export type SendLimitRow = { date: string; free_sends_used: number; free_sends_cap: number };

export type PlanesToday = { used: number; cap: number; left: number };

// Today's count from the caller's own send_limits rows (any order, any
// days). Rows for other days are ignored.
export function planesToday(rows: readonly SendLimitRow[], todayKey: string): PlanesToday {
  const row = rows.find((r) => r.date === todayKey);
  const cap = row ? Math.max(0, row.free_sends_cap) : FREE_PLANES_PER_DAY;
  const used = row ? Math.min(Math.max(0, row.free_sends_used), cap) : 0;
  return { used, cap, left: cap - used };
}

// "2 of 3 left", "None left today".
export function planesLeftText({ left, cap }: PlanesToday): string {
  if (left <= 0) return 'None left today';
  return `${left} of ${cap} left`;
}

// "1 sent today", "No planes sent yet today".
export function planesSentText({ used }: PlanesToday): string {
  if (used === 0) return 'No planes sent yet today';
  return `${used} sent today`;
}

export type DisplayNameProblem = 'empty' | 'too_long' | null;

// A display name can't be blank: an empty name sends the account back to
// onboarding (isProfileComplete).
export function displayNameProblem(raw: string): DisplayNameProblem {
  const name = raw.trim();
  if (name.length === 0) return 'empty';
  if (name.length > DISPLAY_NAME_MAX_LENGTH) return 'too_long';
  return null;
}

// How to name someone in a list: display name, else @handle, else a
// neutral fallback.
export function personLabel(p: { displayName: string | null; handle: string | null }): string {
  const name = p.displayName?.trim();
  if (name) return name;
  const handle = p.handle?.trim();
  if (handle) return `@${handle}`;
  return 'Someone';
}

export type ErrorLike = { message?: string; status?: number; code?: string } | null | undefined;

// Friendly inline text for a failed Settings request. Never shows the raw
// server message.
export function friendlySettingsError(
  action: 'load' | 'save' | 'unblock' | 'load_blocked',
  err: ErrorLike,
): string {
  const message = err?.message?.toLowerCase() ?? '';
  const network =
    err?.status === 0 ||
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('timed out');
  if (network) return 'We couldn’t reach Paper Trail. Check your connection and try again.';
  switch (action) {
    case 'load':
      return 'Couldn’t load this right now. Try again in a moment.';
    case 'load_blocked':
      return 'Couldn’t load your blocked list. Try again in a moment.';
    case 'unblock':
      return 'Couldn’t unblock them. Try again in a moment.';
    case 'save':
      return 'Couldn’t save that. Try again in a moment.';
  }
}

// Delete account: the typed confirmation must be the handle exactly (case
// included). Surrounding spaces and one leading "@" are allowed, since the
// screen shows the handle as "@handle".
export function deleteConfirmMatches(typed: string, handle: string | null | undefined): boolean {
  if (!handle) return false;
  const value = typed.trim().replace(/^@/, '');
  return value.length > 0 && value === handle;
}

// What the delete-account function answers, or what went wrong reaching it.
export type DeleteAccountFailure =
  | 'network'
  | 'not_signed_in'
  | 'delete_failed'
  | 'not_configured'
  | 'unknown';

export function deleteAccountErrorText(failure: DeleteAccountFailure): string {
  switch (failure) {
    case 'network':
      // No promise that nothing was deleted: the request may have reached
      // the server before the connection dropped.
      return 'We couldn’t reach Paper Trail. Check your connection and try again.';
    case 'not_signed_in':
      return 'Your sign-in has expired. Sign out, sign back in, then try again. Nothing was deleted.';
    default:
      return 'We couldn’t delete your account just now. Nothing was deleted. Try again in a moment.';
  }
}

// The function's error code (from its JSON answer), as a failure kind.
export function deleteAccountFailureFromCode(code: unknown): DeleteAccountFailure {
  return code === 'not_signed_in' || code === 'delete_failed' || code === 'not_configured'
    ? code
    : 'unknown';
}

// The app's own on-device keys for one user: every AsyncStorage key that
// starts with "paper-trail:" and ends with ":<userId>" (today the read
// markers; future per-user keys should follow the same pattern). Other
// users' keys on a shared device, and Supabase's own keys, are left alone.
export function appKeysForUser(keys: readonly string[], userId: string): string[] {
  if (!userId) return [];
  return keys.filter((k) => k.startsWith('paper-trail:') && k.endsWith(`:${userId}`));
}
