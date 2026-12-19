import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoldButton, TextLink } from '@/components/onboarding-ui';
import { CardLink, RowDivider, SettingsRow, SettingsSection } from '@/components/settings-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { GEOCODING_CREDIT, formatCityLine } from '@/lib/geocoding';
import {
  SELECTABLE_VISIBILITIES,
  cooldownEndsAt,
  setLocationVisibility,
  type HomeCity,
  type LocationVisibility,
} from '@/lib/location';
import { fetchSendOptions } from '@/lib/messages';
import { useOnboarding } from '@/lib/onboarding';
import { fetchPlanesToday } from '@/lib/settings';
import {
  friendlySettingsError,
  planesLeftText,
  planesSentText,
  type PlanesToday,
} from '@/lib/settings-core';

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
  const { session, profile, refreshProfile, signOut } = useAuth();
  const userId = session?.user.id ?? null;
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
      setError(friendlySettingsError('save', err as Error));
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
          {/* 1. Profile */}
          <SettingsSection label="Profile">
            <ThemedText style={styles.name} numberOfLines={2}>
              {profile?.display_name?.trim() || 'No name yet'}
            </ThemedText>
            {profile?.handle ? (
              <ThemedText type="small" themeColor="textSecondary">
                @{profile.handle}
              </ThemedText>
            ) : null}
            <ThemedText type="small">{city ? formatCityLine(city) : 'No home city yet'}</ThemedText>
            <CardLink label="Edit name" onPress={() => router.push('/settings/name')} />
          </SettingsSection>

          {/* 2. Planes today */}
          {userId ? <PlanesTodayCard userId={userId} /> : null}

          {/* 3. Location and privacy */}
          <SettingsSection label="Location and privacy">
            <ThemedText type="smallBold">Home city</ThemedText>
            <ThemedText type="small">{city ? formatCityLine(city) : 'Not set'}</ThemedText>
            {inCooldown && cooldownEnd ? (
              <>
                <ThemedText type="small" themeColor="textSecondary">
                  You can change it again on {cooldownEnd.toLocaleDateString()}.
                </ThemedText>
                {/* DEV-ONLY(city-cooldown): dev_testers skip the cooldown in
                    set_home_city(). Stripped from release builds by __DEV__;
                    the server still refuses anyone not on dev_testers. */}
                {__DEV__ ? (
                  <CardLink
                    label="Change anyway (dev testers only)"
                    onPress={() => router.push('/settings/city')}
                  />
                ) : null}
              </>
            ) : (
              <CardLink
                label="Change"
                accessibilityLabel="Change home city"
                onPress={() => router.push('/settings/city')}
              />
            )}

            <View style={styles.subsection}>
              <ThemedText type="smallBold" accessibilityRole="header">
                Who can see your location
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                What people you write to, and people who write to you, can see. Changes apply right
                away, including to letters already in flight.
              </ThemedText>
            </View>

            <View accessibilityRole="radiogroup" style={styles.options}>
              {SELECTABLE_VISIBILITIES.map((visibility) => {
                const selected = visibility === current;
                return (
                  <Pressable
                    key={visibility}
                    onPress={() => choose(visibility)}
                    disabled={pending !== null}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, disabled: pending !== null }}
                    style={({ pressed }) => [
                      styles.option,
                      selected && styles.optionSelected,
                      pressed && styles.pressed,
                    ]}>
                    <View style={[styles.radio, selected && styles.radioSelected]} />
                    <View style={styles.optionText}>
                      <ThemedText type="smallBold">
                        {VISIBILITY_TITLES[visibility]}
                        {visibility === 'hidden' ? ' (default)' : ''}
                      </ThemedText>
                      <ThemedText type="small">
                        {visibilityDescription(visibility, city)}
                      </ThemedText>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {error ? (
              <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
                {error}
              </ThemedText>
            ) : null}
          </SettingsSection>

          {/* 4. People */}
          <SettingsSection label="People" flush>
            <SettingsRow
              title="Blocked people"
              chevron
              onPress={() => router.push('/settings/blocked')}
            />
          </SettingsSection>

          {/* 5. About */}
          <SettingsSection label="About" flush>
            <SettingsRow
              title="Version"
              value={Constants.expoConfig?.version ?? '—'}
              accessibilityLabel={`Version ${Constants.expoConfig?.version ?? 'unknown'}`}
            />
            <RowDivider />
            {/* Placeholders until the documents exist. */}
            <SettingsRow title="Privacy policy" value="Coming soon" />
            <RowDivider />
            <SettingsRow title="Terms" value="Coming soon" />
            <RowDivider />
            <Pressable
              onPress={() => Linking.openURL(GEOCODING_CREDIT.url)}
              accessibilityRole="link"
              style={({ pressed }) => [styles.credit, pressed && styles.pressed]}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.creditText}>
                {GEOCODING_CREDIT.text}
              </ThemedText>
            </Pressable>
          </SettingsSection>

          {/* 6. Account */}
          <AccountCard onSignOut={signOut} />

          {/* DEV-ONLY(onboarding-replay): stripped from release builds by
              __DEV__, and shown only to dev testers. */}
          {__DEV__ ? <DevOnboardingReplay /> : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

// Today's free planes, from the caller's own send_limits row. Refreshed
// each time Settings comes into focus (e.g. back from sending).
function PlanesTodayCard({ userId }: { userId: string }) {
  const [planes, setPlanes] = useState<PlanesToday | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      fetchPlanesToday(userId).then(
        (result) => {
          if (cancelled) return;
          setPlanes(result);
          setLoadError(null);
        },
        (err) => {
          if (!cancelled) setLoadError(friendlySettingsError('load', err));
        },
      );
      return () => {
        cancelled = true;
      };
    }, [userId]),
  );

  return (
    <SettingsSection label="Planes today">
      {planes ? (
        <View
          accessible
          accessibilityLabel={`Free planes today: ${planesLeftText(planes)}. ${planesSentText(planes)}.`}>
          <View style={styles.planesRow}>
            <ThemedText style={styles.planesBig}>{planesLeftText(planes)}</ThemedText>
            <View style={styles.planeDots}>
              {Array.from({ length: planes.cap }, (_, i) => (
                <View key={i} style={[styles.planeDot, i < planes.left && styles.planeDotLeft]} />
              ))}
            </View>
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {planesSentText(planes)} · {planes.cap} free planes a day
          </ThemedText>
        </View>
      ) : loadError ? (
        <ThemedText type="small" themeColor="error">
          {loadError}
        </ThemedText>
      ) : (
        <ThemedText type="small" themeColor="textSecondary">
          Counting…
        </ThemedText>
      )}
    </SettingsSection>
  );
}

// Sign out, with a confirm step.
function AccountCard({ onSignOut }: { onSignOut: () => Promise<void> | void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <SettingsSection label="Account" flush={!confirming}>
      {confirming ? (
        <View style={styles.confirm} accessibilityLiveRegion="polite">
          <ThemedText type="smallBold">Sign out of Paper Trail on this device?</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Your planes and contacts stay with your account. Sign in again with your phone number.
          </ThemedText>
          <GoldButton
            label="Sign out"
            busy={busy}
            busyLabel="Signing out…"
            onPress={async () => {
              setBusy(true);
              try {
                await onSignOut();
              } finally {
                setBusy(false);
              }
            }}
          />
          <TextLink label="Cancel" align="center" onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <SettingsRow title="Sign out" tone="gold" onPress={() => setConfirming(true)} />
      )}
      {confirming ? null : (
        <>
          <RowDivider />
          <SettingsRow
            title="Delete account"
            tone="red"
            chevron
            onPress={() => router.push('/settings/delete-account')}
          />
        </>
      )}
    </SettingsSection>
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
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.one,
    paddingBottom: Spacing.five,
  },
  name: {
    fontFamily: Fonts.display,
    fontSize: 26,
    lineHeight: 32,
  },
  planesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  planesBig: {
    fontFamily: Fonts.display,
    fontSize: 22,
    lineHeight: 30,
    flexShrink: 1,
  },
  planeDots: {
    flexDirection: 'row',
    gap: Spacing.one + 2,
  },
  planeDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: PaperColors.gold,
  },
  planeDotLeft: {
    backgroundColor: PaperColors.gold,
  },
  subsection: {
    marginTop: Spacing.three,
    gap: Spacing.one,
  },
  options: {
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    minHeight: 44,
    backgroundColor: PaperColors.paper,
  },
  optionSelected: {
    backgroundColor: PaperColors.sky,
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: PaperColors.ink,
    marginTop: 2,
  },
  radioSelected: {
    backgroundColor: PaperColors.ink,
  },
  pressed: {
    opacity: 0.7,
  },
  credit: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  creditText: {
    fontSize: 12,
    lineHeight: 16,
  },
  confirm: {
    gap: Spacing.two,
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
