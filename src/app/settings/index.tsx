import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { formatCityLine } from '@/lib/geocoding';
import { fetchSendOptions } from '@/lib/messages';
import { useOnboarding } from '@/lib/onboarding';
import {
  SELECTABLE_VISIBILITIES,
  cooldownEndsAt,
  setLocationVisibility,
  type HomeCity,
  type LocationVisibility,
} from '@/lib/location';

const VISIBILITY_TITLES: Record<LocationVisibility, string> = {
  hidden: 'Hidden',
  region: 'Region',
  city: 'City',
  precise: 'Precise',
};

// What *other people* see about you, in letters you send and letters you
// receive -- must match get_flight_view() in
// supabase/migrations/20261217120100_message_routes_and_flight_view.sql.
function visibilityDescription(visibility: LocationVisibility, city: HomeCity | null): string {
  const region = city ? [city.region, city.country].filter(Boolean).join(', ') : 'your region';
  const cityLine = city ? `${city.name}, ${city.country}` : 'your city';
  switch (visibility) {
    case 'hidden':
      return 'Only which way letters fly and when they arrive. No place, no distance.';
    case 'region':
      return `Also “${region}” and the distance to the nearest 100 miles.`;
    case 'city':
      return `Also “${cityLine}” and the distance to the nearest 10 miles.`;
    case 'precise':
      return `Also “${cityLine}” and the exact distance.`;
  }
}

export default function SettingsScreen() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [pending, setPending] = useState<LocationVisibility | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read once on mount: the cooldown is shown in days, not live-updating.
  const [now] = useState(() => Date.now());

  const city = profile?.homeCity ?? null;
  const current = pending ?? profile?.location_visibility ?? 'hidden';
  const cooldownEnd = city ? cooldownEndsAt(city) : null;
  const inCooldown = cooldownEnd !== null && cooldownEnd.getTime() > now;

  async function choose(visibility: LocationVisibility) {
    if (visibility === current) return;
    setError(null);
    setPending(visibility);
    try {
      await setLocationVisibility(visibility);
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save — try again.');
    } finally {
      setPending(null);
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}>
          <ThemedText type="subtitle">Home city</ThemedText>
          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">{city ? formatCityLine(city) : 'Not set'}</ThemedText>
            {inCooldown && cooldownEnd ? (
              <>
                <ThemedText type="small" themeColor="textSecondary">
                  You can change it again on {cooldownEnd.toLocaleDateString()}.
                </ThemedText>
                {/* DEV-ONLY(city-cooldown): dev_testers skip the cooldown in
                    set_home_city(). Stripped from release builds by __DEV__;
                    the server still refuses anyone not on dev_testers. */}
                {__DEV__ ? (
                  <Pressable onPress={() => router.push('/settings/city')} hitSlop={8}>
                    <ThemedText type="link" themeColor="accentOnCard">
                      Change anyway (dev testers only)
                    </ThemedText>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <Pressable onPress={() => router.push('/settings/city')} hitSlop={8}>
                <ThemedText type="link" themeColor="accentOnCard">
                  Change
                </ThemedText>
              </Pressable>
            )}
          </ThemedView>

          <ThemedText type="subtitle">Who can see your location</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            What people you write to, and people who write to you, can see. Changes apply right
            away, including to letters already in flight.
          </ThemedText>

          <ThemedView accessibilityRole="radiogroup" style={styles.options}>
            {SELECTABLE_VISIBILITIES.map((visibility) => {
              const selected = visibility === current;
              return (
                <Pressable
                  key={visibility}
                  onPress={() => choose(visibility)}
                  disabled={pending !== null}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: pending !== null }}
                  style={({ pressed }) => [pressed && styles.pressed]}>
                  <ThemedView
                    type={selected ? 'backgroundSelected' : 'backgroundElement'}
                    style={styles.option}>
                    <ThemedView style={[styles.radio, selected && styles.radioSelected]} />
                    <ThemedView style={styles.optionText}>
                      <ThemedText type="smallBold">
                        {VISIBILITY_TITLES[visibility]}
                        {visibility === 'hidden' ? ' (default)' : ''}
                      </ThemedText>
                      <ThemedText type="small">{visibilityDescription(visibility, city)}</ThemedText>
                    </ThemedView>
                  </ThemedView>
                </Pressable>
              );
            })}
          </ThemedView>

          {error ? (
            <ThemedText type="small" themeColor="error">
              {error}
            </ThemedText>
          ) : null}

          {/* DEV-ONLY(onboarding-replay): stripped from release builds by
              __DEV__, and shown only to dev testers. */}
          {__DEV__ ? <DevOnboardingReplay /> : null}

          <Pressable onPress={() => signOut()} style={styles.signOut} hitSlop={8}>
            <ThemedText type="link">Sign out</ThemedText>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

// ============================================================================
// DEV-ONLY(onboarding-replay) -- remove with dev_testers.
// ============================================================================
// Runs the first-run flow again with this account as a dry run: every step
// shows, but no SMS is sent, the code isn't checked (you're already signed
// in), and the name/handle, home city and practice plane are not saved or
// sent. The handle field still checks availability (a read). "Exit" on any
// step, or finishing the last one, ends the dry run.
function DevOnboardingReplay() {
  const { setMode } = useOnboarding();
  const [isDevTester, setIsDevTester] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchSendOptions().then(
      (options) => {
        if (!cancelled) setIsDevTester(options.devTimeScaleAvailable);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!isDevTester) return null;

  return (
    <ThemedView style={styles.devPanel}>
      <ThemedText type="smallBold">DEV ONLY · onboarding</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Dry run with this account: no SMS, nothing saved, no plane sent.
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setMode('replay');
          router.push('/welcome');
        }}
        style={({ pressed }) => [styles.devButton, pressed && styles.pressed]}>
        <ThemedText type="smallBold">Replay onboarding (dry run)</ThemedText>
      </Pressable>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.three,
    gap: Spacing.two,
  },
  card: {
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.one,
    marginBottom: Spacing.three,
  },
  options: {
    gap: Spacing.two,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three,
    borderRadius: Spacing.two,
    padding: Spacing.three,
  },
  optionText: {
    flex: 1,
    gap: 2,
    backgroundColor: 'transparent',
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: PaperColors.ink,
    marginTop: 2,
    backgroundColor: 'transparent',
  },
  radioSelected: {
    backgroundColor: PaperColors.ink,
  },
  pressed: {
    opacity: 0.7,
  },
  signOut: {
    marginTop: Spacing.four,
    alignSelf: 'flex-start',
  },
  devPanel: {
    marginTop: Spacing.four,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: PaperColors.gold,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  devButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: PaperColors.gold,
  },
});
