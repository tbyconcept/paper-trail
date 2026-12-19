import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View, type HostInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KeyboardScrollView } from '@/components/keyboard-scroll-view';
import { TextLink } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { useOnboarding } from '@/lib/onboarding';
import { DeleteAccountError, deleteMyAccount } from '@/lib/settings';
import { deleteAccountErrorText, deleteConfirmMatches } from '@/lib/settings-core';

const WHAT_GOES = [
  'Your letters: every plane you’ve sent and every one you’ve received.',
  'Planes still in flight. They never arrive.',
  'Your contacts, hellos waiting for you, and the people you’ve blocked.',
  'Letters you already delivered. They disappear for the people who got them.',
  'Your name, handle and home city.',
];

// Delete account, for good. Confirm by typing your handle; the
// delete-account Edge Function then deletes the signed-in user (never one
// named by the app), and the app signs out to Welcome.
export default function DeleteAccountScreen() {
  const { session, profile } = useAuth();
  // DEV-ONLY(onboarding-replay): in the dry-run replay the button never
  // calls the function (deleteMyAccount returns 'dry_run').
  const { dryRun, setMode } = useOnboarding();
  const handle = profile?.handle ?? null;
  const [dryRunDone, setDryRunDone] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = deleteConfirmMatches(typed, handle);
  // The field, the red button and Keep my account: kept above the keyboard.
  const confirmBlock = useRef<HostInstance>(null);

  async function deleteAccount() {
    if (!matches || busy || !session) return;
    setBusy(true);
    setError(null);
    setDryRunDone(false);
    try {
      const result = await deleteMyAccount(session.user.id, { dryRun });
      if (result === 'dry_run') {
        setDryRunDone(true);
        setBusy(false);
        return;
      }
      // Signed out: the root layout's guards take over and show Welcome.
      setMode('off');
    } catch (err) {
      setError(deleteAccountErrorText(err instanceof DeleteAccountError ? err.failure : 'unknown'));
      setBusy(false);
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <KeyboardScrollView
          contentInsetAdjustmentBehavior="automatic"
          revealOnKeyboard={confirmBlock}
          contentContainerStyle={styles.content}>
          {/* DEV-ONLY(onboarding-replay) */}
          {dryRun ? (
            <View style={styles.devPanel}>
              <ThemedText type="smallBold">DEV ONLY · dry run</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                The onboarding replay is on: the button below won’t delete anything.
              </ThemedText>
            </View>
          ) : null}

          <ThemedText style={styles.heading} accessibilityRole="header">
            Delete your account for good?
          </ThemedText>

          <View style={styles.card}>
            <ThemedText type="smallBold">This deletes, for you and everyone else:</ThemedText>
            {WHAT_GOES.map((line) => (
              <View key={line} style={styles.bulletRow}>
                <View style={styles.bullet} />
                <ThemedText type="small" style={styles.bulletText}>
                  {line}
                </ThemedText>
              </View>
            ))}
          </View>

          <ThemedText type="small" themeColor="textSecondary">
            This can’t be undone. You can sign up again with the same phone number, but you’ll start
            with an empty account.
          </ThemedText>

          <View ref={confirmBlock} collapsable={false} style={styles.confirmBlock}>
            <View style={styles.field}>
              <ThemedText type="smallBold" nativeID="confirmLabel">
                {handle
                  ? `To confirm, type your handle: @${handle}`
                  : 'To confirm, type your handle'}
              </ThemedText>
              <TextInput
                style={styles.input}
                value={typed}
                onChangeText={(text) => {
                  setTyped(text);
                  setError(null);
                }}
                placeholder={handle ? `@${handle}` : '@handle'}
                placeholderTextColor={PaperColors.pencil}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                editable={!busy}
                returnKeyType="done"
                onSubmitEditing={deleteAccount}
                accessibilityLabel={
                  handle
                    ? `To confirm, type your handle, ${handle}`
                    : 'To confirm, type your handle'
                }
                accessibilityLabelledBy="confirmLabel"
              />
            </View>

            {dryRunDone ? (
              <ThemedText type="smallBold" accessibilityLiveRegion="polite">
                Dry run: nothing was deleted and nothing was sent.
              </ThemedText>
            ) : null}
            {error ? (
              <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
                {error}
              </ThemedText>
            ) : null}

            <Pressable
              onPress={deleteAccount}
              disabled={!matches || busy}
              accessibilityRole="button"
              accessibilityLabel="Delete my account forever"
              accessibilityHint={matches ? undefined : 'Type your handle first'}
              accessibilityState={{ disabled: !matches || busy, busy }}
              style={({ pressed }) => [
                styles.deleteButton,
                (!matches || busy) && styles.deleteButtonInactive,
                pressed && styles.pressed,
              ]}>
              <ThemedText type="button" style={styles.deleteButtonText}>
                {busy ? 'Deleting…' : 'Delete my account forever'}
              </ThemedText>
            </Pressable>
            <TextLink label="Keep my account" align="center" onPress={() => router.back()} />
          </View>
        </KeyboardScrollView>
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
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
  },
  confirmBlock: {
    gap: Spacing.three,
  },
  heading: {
    fontFamily: Fonts.display,
    fontSize: 24,
    lineHeight: 30,
  },
  card: {
    backgroundColor: PaperColors.paperDark,
    borderRadius: Spacing.two + Spacing.one,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  bullet: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 7,
    backgroundColor: PaperColors.postalRed,
  },
  bulletText: {
    flex: 1,
  },
  field: {
    gap: Spacing.one,
  },
  input: {
    fontFamily: Fonts.body,
    fontSize: 18,
    color: PaperColors.ink,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
    ...Platform.select({ web: { outlineColor: PaperColors.ink } }),
  },
  deleteButton: {
    backgroundColor: PaperColors.postalRed,
    borderRadius: Spacing.three,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.four,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonInactive: {
    opacity: 0.45,
  },
  deleteButtonText: {
    color: PaperColors.white,
  },
  pressed: {
    opacity: 0.75,
  },
  devPanel: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: PaperColors.gold,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.one,
  },
});
