import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoldButton } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { saveDisplayName } from '@/lib/settings';
import {
  DISPLAY_NAME_MAX_LENGTH,
  displayNameProblem,
  friendlySettingsError,
} from '@/lib/settings-core';

// Edit the display name (the handle stays as it is). Uses the same direct
// update as onboarding; a blank name is refused here, because an empty
// name would send the account back to onboarding.
export default function EditNameScreen() {
  const { session, profile, refreshProfile } = useAuth();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = displayNameProblem(name);
  const unchanged = name.trim() === (profile?.display_name ?? '').trim();

  async function save() {
    setSubmitted(true);
    setError(null);
    if (problem || !session) return;
    if (unchanged) {
      router.back();
      return;
    }
    setSaving(true);
    try {
      await saveDisplayName(session.user.id, name);
      await refreshProfile();
      router.back();
    } catch (err) {
      setError(friendlySettingsError('save', err as Error));
      setSaving(false);
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <View style={styles.content}>
          <ThemedText type="smallBold" nativeID="nameLabel">
            Your name
          </ThemedText>
          <TextInput
            style={styles.input}
            placeholder="Ada Lovelace"
            placeholderTextColor={PaperColors.pencil}
            textContentType="name"
            autoComplete="name"
            autoFocus
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            value={name}
            onChangeText={setName}
            onSubmitEditing={save}
            returnKeyType="done"
            accessibilityLabel="Your name"
            accessibilityLabelledBy="nameLabel"
          />
          <ThemedText type="small" themeColor="textSecondary">
            This is how friends see you. Your handle @{profile?.handle ?? ''} stays the same.
          </ThemedText>
          {submitted && problem === 'empty' ? (
            <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
              Add your name so friends recognize you.
            </ThemedText>
          ) : null}
          {error ? (
            <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
              {error}
            </ThemedText>
          ) : null}
          <View style={styles.actions}>
            <GoldButton label="Save" busy={saving} busyLabel="Saving…" onPress={save} />
          </View>
        </View>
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
  },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    gap: Spacing.two,
  },
  input: {
    fontFamily: Fonts.body,
    fontSize: 18,
    color: PaperColors.ink,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
  actions: {
    marginTop: Spacing.two,
  },
});
