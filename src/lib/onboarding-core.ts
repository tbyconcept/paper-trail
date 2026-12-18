// Pure logic behind first-run onboarding (src/app/welcome.tsx and
// src/app/onboarding/*). No imports, so `node --test` can run its test
// without the app's bundler (see onboarding-core.test.mjs).

// HANDLES ----------------------------------------------------------------

export const HANDLE_MIN_LENGTH = 3;
export const HANDLE_MAX_LENGTH = 20;

// What the user typed, as the handle field shows and saves it: no leading
// "@" (the field already shows one), no surrounding spaces, lowercase.
// Other characters are kept so the field can say what is wrong with them.
export function normalizeHandleInput(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export type HandleValidation =
  | { ok: true }
  | { ok: false; reason: 'empty' | 'too_short' | 'too_long' | 'invalid_chars' };

// Same rule as the app has always used: 3-20 of a-z, 0-9 and underscore.
export function validateHandle(handle: string): HandleValidation {
  if (handle.length === 0) return { ok: false, reason: 'empty' };
  if (!/^[a-z0-9_]*$/.test(handle)) return { ok: false, reason: 'invalid_chars' };
  if (handle.length < HANDLE_MIN_LENGTH) return { ok: false, reason: 'too_short' };
  if (handle.length > HANDLE_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true };
}

// The rule itself is always shown under the field, so this names what to
// fix instead of repeating it.
export function handleProblemText(
  reason: Exclude<HandleValidation, { ok: true }>['reason'],
  handle = '',
): string {
  switch (reason) {
    case 'empty':
      return 'Choose a handle.';
    case 'invalid_chars': {
      const bad = [...handle].find((ch) => !/[a-z0-9_]/.test(ch));
      if (bad === undefined) return 'That character can’t be used in a handle.';
      if (/\s/.test(bad)) return 'Spaces can’t be used in a handle.';
      return `“${bad}” can’t be used in a handle.`;
    }
    case 'too_short':
      return `At least ${HANDLE_MIN_LENGTH} characters.`;
    case 'too_long':
      return `At most ${HANDLE_MAX_LENGTH} characters.`;
  }
}

// RESUMING ---------------------------------------------------------------

export type OnboardingProfile = {
  handle: string | null;
  displayName: string | null;
  hasHomeCity: boolean;
};

export function isProfileComplete(profile: OnboardingProfile | null): boolean {
  return resumeStep(profile) === 'done';
}

// The first unfinished signed-in step. The practice plane is never
// required: once the handle, name and city are set, onboarding is done.
export function resumeStep(profile: OnboardingProfile | null): 'profile' | 'city' | 'done' {
  if (!profile) return 'profile';
  if (!profile.handle?.trim() || !profile.displayName?.trim()) return 'profile';
  if (!profile.hasHomeCity) return 'city';
  return 'done';
}

// FRIENDLY ERRORS --------------------------------------------------------

// Errors from Supabase Auth (signInWithOtp / verifyOtp), as far as these
// screens need them. Never shown raw.
export type AuthErrorLike = { status?: number; code?: string; message?: string } | null | undefined;

function looksLikeNetwork(err: AuthErrorLike): boolean {
  const message = err?.message?.toLowerCase() ?? '';
  return (
    err?.status === 0 ||
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('timed out')
  );
}

function looksRateLimited(err: AuthErrorLike): boolean {
  return (
    err?.status === 429 ||
    (err?.code ?? '').includes('rate_limit') ||
    (err?.message ?? '').toLowerCase().includes('rate limit')
  );
}

export function friendlyAuthError(step: 'send_code' | 'verify', err: AuthErrorLike): string {
  if (looksLikeNetwork(err))
    return 'We couldn’t reach Paper Trail. Check your connection and try again.';
  if (looksRateLimited(err)) return 'Too many tries. Wait a minute, then try again.';
  if (step === 'verify') return 'That code didn’t work. Check it, or tap Resend code.';
  return 'We couldn’t send a code to that number. Check it and try again.';
}
