import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { PaperColors, Spacing } from '@/constants/theme';
import { devResetSendLimit } from '@/lib/dev-tools';

export default function PaywallScreen() {
  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <ThemedText type="title">Shop</ThemedText>
        <ThemedText themeColor="textSecondary">
          Extra sends and cosmetic packs (pen colors, paper textures, plane styles) are wired up in
          build step 8, alongside the daily free-send limit.
        </ThemedText>

        {/* DEV-ONLY(send-limit): TEMPORARY -- remove in build step 8. */}
        {__DEV__ ? <DevSendLimitReset /> : null}

        <Pressable onPress={() => router.back()} style={styles.closeButton}>
          <ThemedText type="smallBold">Close</ThemedText>
        </Pressable>
      </SafeAreaView>
    </ThemedView>
  );
}

// DEV-ONLY(send-limit): TEMPORARY -- remove in build step 8, along with
// src/lib/dev-tools.ts and the dev_reset_send_limit migration.
function DevSendLimitReset() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleReset() {
    setError(null);
    setBusy(true);
    try {
      await devResetSendLimit();
      // Back to Compose -- the draft is still there, so just tap Send again.
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ThemedView style={styles.devPanel}>
      <ThemedText type="smallBold">DEV ONLY · temporary</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Hidden in release builds. Works only for accounts in public.dev_testers.
      </ThemedText>
      <Pressable
        onPress={handleReset}
        disabled={busy}
        style={({ pressed }) => [styles.devButton, (pressed || busy) && styles.devButtonDisabled]}>
        <ThemedText type="smallBold">
          {busy ? 'Resetting…' : "Reset today's free sends"}
        </ThemedText>
      </Pressable>
      {error ? (
        <ThemedText type="small" themeColor="accent">
          {error}
        </ThemedText>
      ) : null}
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
    gap: Spacing.three,
  },
  closeButton: {
    marginTop: 'auto',
    alignItems: 'center',
    paddingVertical: Spacing.three,
    marginBottom: Spacing.three,
  },
  devPanel: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: PaperColors.postalRed,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  devButton: {
    alignItems: 'center',
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: PaperColors.postalRed,
  },
  devButtonDisabled: {
    opacity: 0.5,
  },
});
