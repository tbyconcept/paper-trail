// First-run onboarding: which mode the flow is in, and the few server calls
// it makes. Nothing here is new on the server: the handle check reads the
// existing `profiles` view, the profile is saved with the same update the
// old handle screen used, the city goes through set_home_city (via the
// shared CityPicker) and the practice plane through send_message.
//
// MODES (in memory only, never stored)
//   off     -- not onboarding. A signed-in user missing a handle, display
//              name or home city still sees the onboarding steps (the root
//              layout's guard).
//   live    -- a real first run past its first save: set by the name/handle
//              and city steps just before they save, so the flow stays open
//              through the practice plane once the profile is complete.
//   replay  -- DEV-ONLY(onboarding-replay): a dev tester re-running the flow
//              from Settings with their existing account. Every write is
//              skipped (see `dryRun`); reads, like the handle check, still
//              happen.
// Quitting the app forgets the mode: on next open a complete profile goes
// straight to the Inbox, an incomplete one resumes at its first unfinished
// step (resumeStep in onboarding-core.ts).

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { supabase } from '@/lib/supabase';

export type OnboardingMode = 'off' | 'live' | 'replay';

type OnboardingContextValue = {
  mode: OnboardingMode;
  // True in replay mode: skip every write.
  dryRun: boolean;
  setMode: (mode: OnboardingMode) => void;
};

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<OnboardingMode>('off');
  const value = useMemo(() => ({ mode, dryRun: mode === 'replay', setMode }), [mode]);
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding() {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used within an OnboardingProvider');
  return ctx;
}

// Whether someone else already has this handle. Your own handle counts as
// free. Reads the public `profiles` view (id, handle, display_name only).
export async function isHandleTaken(handle: string, myUserId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('handle', handle)
    .neq('id', myUserId)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

export class HandleTakenError extends Error {
  constructor() {
    super('That handle is taken');
    this.name = 'HandleTakenError';
  }
}

// The same write the old handle screen made (users.handle and
// display_name are the columns clients may update). The unique index on
// handle is the real availability check: a race loses with 23505.
export async function saveHandleAndName(
  userId: string,
  handle: string,
  displayName: string,
): Promise<void> {
  const { error } = await supabase
    .from('users')
    .update({ handle, display_name: displayName })
    .eq('id', userId);
  if (error) {
    if (error.code === '23505') throw new HandleTakenError();
    throw error;
  }
}
