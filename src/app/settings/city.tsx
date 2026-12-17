import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CityPicker } from '@/components/city-picker';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { CITY_CHANGE_COOLDOWN_DAYS } from '@/lib/location';

export default function SettingsCityScreen() {
  const { refreshProfile } = useAuth();

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <ThemedText type="small" themeColor="textSecondary">
          You can change your home city once every {CITY_CHANGE_COOLDOWN_DAYS} days. Letters already
          in flight keep the distance they started with.
        </ThemedText>
        <CityPicker
          onSaved={async () => {
            await refreshProfile();
            router.back();
          }}
        />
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
    paddingTop: Spacing.three,
    gap: Spacing.two,
  },
});
