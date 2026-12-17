import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CityPicker } from '@/components/city-picker';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';

// Onboarding step after the handle screen. Also shown to accounts created
// before location existed (the root layout's guard sends anyone with a
// handle but no home city here). No skip: the city drives distance and
// duration.
export default function HomeCityScreen() {
  const { refreshProfile } = useAuth();

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <ThemedText type="title">Your home city</ThemedText>
        <ThemedText themeColor="textSecondary">
          Your letters take off from here, and it sets how far they fly. Nobody sees it unless you
          choose to show it in Settings — it starts hidden.
        </ThemedText>
        {/* The root layout's guard moves on once the profile has a city. */}
        <CityPicker onSaved={refreshProfile} />
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    gap: Spacing.two,
  },
});
