import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { fetchOwnHomeCity, type HomeCity, type LocationVisibility } from '@/lib/location';
import { supabase } from '@/lib/supabase';

export type Profile = {
  id: string;
  handle: string | null;
  display_name: string | null;
  location_visibility: LocationVisibility;
  // The signed-in user's own home city (readable only by them). Null until
  // they pick one -- the root layout routes them to the city screen.
  homeCity: HomeCity | null;
};

type AuthContextValue = {
  session: Session | null;
  profile: Profile | null;
  // True until the initial session + profile lookup resolves.
  loading: boolean;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadProfile(userId: string) {
    const [userResult, homeCityResult] = await Promise.allSettled([
      supabase
        .from('users')
        .select('id, handle, display_name, location_visibility')
        .eq('id', userId)
        .maybeSingle(),
      fetchOwnHomeCity(userId),
    ]);
    if (userResult.status === 'rejected' || userResult.value.error) {
      console.warn(
        'Failed to load profile',
        userResult.status === 'rejected' ? userResult.reason : userResult.value.error,
      );
      return;
    }
    if (homeCityResult.status === 'rejected') {
      console.warn('Failed to load home city', homeCityResult.reason);
    }
    const row = userResult.value.data;
    setProfile(
      row
        ? {
            ...row,
            homeCity: homeCityResult.status === 'fulfilled' ? homeCityResult.value : null,
          }
        : null,
    );
  }

  useEffect(() => {
    let cancelled = false;

    supabase.auth.getSession().then(async ({ data: { session: initialSession } }) => {
      if (cancelled) return;
      setSession(initialSession);
      if (initialSession) {
        await loadProfile(initialSession.user.id);
      }
      if (!cancelled) setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        loadProfile(nextSession.user.id);
      } else {
        setProfile(null);
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      profile,
      loading,
      refreshProfile: async () => {
        if (session) await loadProfile(session.user.id);
      },
      signOut: async () => {
        await supabase.auth.signOut();
      },
    }),
    [session, profile, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
