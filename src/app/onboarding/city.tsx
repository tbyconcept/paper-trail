import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { CityPicker } from '@/components/city-picker';
import { GoldButton, OnboardingFrame, backTo } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { formatCityLine } from '@/lib/geocoding';
import { useOnboarding } from '@/lib/onboarding';

// First-run step 5 (dot 4): the home city, through the same CityPicker as
// Settings (search, pick, confirm; saved by set_home_city). Visibility is
// not touched, so it stays Hidden (the column's default).
export default function OnboardingCityScreen() {
  const { profile, refreshProfile } = useAuth();
  const { dryRun, setMode } = useOnboarding();
  // Back here from the first-flight step: the city is already saved, so
  // show it and move on. (The first save doesn't start set_home_city's
  // weekly limit, so one change would be allowed here; re-picking from
  // this step is left for a later design pass. Settings can change it.)
  const saved = dryRun ? null : (profile?.homeCity ?? null);

  return (
    <OnboardingFrame step={4} back={backTo('/onboarding/profile')} scroll={false}>
      <ThemedText type="title" accessibilityRole="header">
        Home city
      </ThemedText>
      <ThemedText themeColor="textSecondary">
        Where do your planes take off? Distance to your friends sets how long a flight takes.
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Others won&rsquo;t see your city unless you choose to share it in Settings.
      </ThemedText>

      {saved ? (
        <View style={styles.saved}>
          <ThemedText type="smallBold">{formatCityLine(saved)}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            You can change it later in Settings.
          </ThemedText>
          <GoldButton label="Continue" onPress={() => router.push('/onboarding/first-flight')} />
        </View>
      ) : (
        <CityPicker
          // DEV-ONLY(onboarding-replay): nothing is saved in a dry run.
          saveCity={dryRun ? async () => {} : undefined}
          onSaved={async () => {
            if (!dryRun) {
              // Keep onboarding open for the first flight (see _layout).
              setMode('live');
              await refreshProfile();
            }
            router.push('/onboarding/first-flight');
          }}
        />
      )}
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  saved: {
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
});
