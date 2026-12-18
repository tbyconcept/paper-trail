import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextStyle } from 'react-native';

import { GoldButton, OnboardingFrame } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import {
  HandleTakenError,
  isHandleTaken,
  saveHandleAndName,
  useOnboarding,
} from '@/lib/onboarding';
import {
  HANDLE_MAX_LENGTH,
  handleProblemText,
  normalizeHandleInput,
  validateHandle,
} from '@/lib/onboarding-core';

const CHECK_DEBOUNCE_MS = 400;
const DISPLAY_NAME_MAX_LENGTH = 50;

// The availability answer for one handle, so a late answer for an older
// value can never show against the current one.
type Availability = { handle: string; state: 'available' | 'taken' | 'error' };

// First-run step 4 (dot 3): display name, then handle.
export default function OnboardingProfileScreen() {
  const { session, profile, refreshProfile } = useAuth();
  const { dryRun, setMode } = useOnboarding();
  const myId = session?.user.id ?? '';

  // Coming back to this step (Back from the city step), the saved values
  // are filled in. A dry run starts empty, like a new account.
  const [displayName, setDisplayName] = useState(dryRun ? '' : (profile?.display_name ?? ''));
  const [handle, setHandle] = useState(dryRun ? '' : (profile?.handle ?? ''));
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [handleFocused, setHandleFocused] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validation = validateHandle(handle);

  useEffect(() => {
    if (!validation.ok || !myId) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      isHandleTaken(handle, myId).then(
        (taken) => {
          if (!cancelled) setAvailability({ handle, state: taken ? 'taken' : 'available' });
        },
        () => {
          if (!cancelled) setAvailability({ handle, state: 'error' });
        },
      );
    }, CHECK_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [handle, validation.ok, myId]);

  const current = availability?.handle === handle ? availability.state : null;

  // The line under the handle field.
  let status: { text: string; tone: 'error' | 'accentOnCard' | 'textSecondary' } | null = null;
  if (!validation.ok) {
    // An empty field says nothing until they try to continue.
    if (validation.reason !== 'empty' || submitted) {
      status = { text: handleProblemText(validation.reason, handle), tone: 'error' };
    }
  } else if (current === 'taken') {
    status = { text: 'Taken', tone: 'error' };
  } else if (current === 'available') {
    // goldText (accentOnCard): 5.28:1 on paper.
    status = { text: 'Available', tone: 'accentOnCard' };
  } else if (current === 'error') {
    status = { text: 'Couldn’t check right now. You can still continue.', tone: 'textSecondary' };
  } else {
    status = { text: 'Checking…', tone: 'textSecondary' };
  }

  const nameMissing = displayName.trim().length === 0;

  async function handleContinue() {
    setSubmitted(true);
    setError(null);
    if (nameMissing || !validation.ok || current === 'taken') return;

    if (dryRun) {
      // DEV-ONLY(onboarding-replay): nothing is saved.
      router.push('/onboarding/city');
      return;
    }
    setSaving(true);
    try {
      // Keep onboarding open once the profile is complete (see _layout).
      setMode('live');
      await saveHandleAndName(myId, handle, displayName.trim());
      await refreshProfile();
      router.push('/onboarding/city');
    } catch (err) {
      if (err instanceof HandleTakenError) {
        setAvailability({ handle, state: 'taken' });
      } else {
        setError('We couldn’t save that. Check your connection and try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    // No Back on a real run: the steps before this one are for signing in.
    <OnboardingFrame step={3} back={router.canGoBack() ? () => router.back() : undefined}>
      <ThemedText type="title" accessibilityRole="header">
        Who&rsquo;s writing?
      </ThemedText>

      <View style={styles.field}>
        <ThemedText type="smallBold" nativeID="nameLabel">
          Your name
        </ThemedText>
        <TextInput
          style={styles.input}
          placeholder="Ada Lovelace"
          placeholderTextColor={PaperColors.pencil}
          textContentType="name"
          autoComplete="name"
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          value={displayName}
          onChangeText={setDisplayName}
          accessibilityLabel="Your name"
          accessibilityLabelledBy="nameLabel"
        />
        {submitted && nameMissing ? (
          <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
            Add your name so friends recognize you.
          </ThemedText>
        ) : null}
      </View>

      <View style={styles.field}>
        <ThemedText type="smallBold" nativeID="handleLabel">
          Handle
        </ThemedText>
        {/* On web the focus ring goes round the whole field, "@" included. */}
        <View style={[styles.handleRow, handleFocused && styles.handleRowFocused]}>
          <ThemedText style={styles.at} importantForAccessibility="no">
            @
          </ThemedText>
          <TextInput
            style={[styles.input, styles.handleInput]}
            onFocus={() => setHandleFocused(true)}
            onBlur={() => setHandleFocused(false)}
            placeholder="paperplane_pilot"
            placeholderTextColor={PaperColors.pencil}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            textContentType="username"
            // Room for a pasted "@" or spaces, which are removed.
            maxLength={HANDLE_MAX_LENGTH + 4}
            value={handle}
            onChangeText={(text) => setHandle(normalizeHandleInput(text))}
            accessibilityLabel="Handle"
            accessibilityLabelledBy="handleLabel"
            accessibilityHint="Lowercase letters, numbers and underscores"
          />
        </View>
        {status ? (
          <ThemedText type="smallBold" themeColor={status.tone} accessibilityLiveRegion="polite">
            {status.text}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          Lowercase letters, numbers and underscores.
        </ThemedText>
      </View>

      <ThemedText themeColor="textSecondary">Friends can find you by your handle.</ThemedText>

      {error ? (
        <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
          {error}
        </ThemedText>
      ) : null}

      <GoldButton label="Continue" busyLabel="Saving…" busy={saving} onPress={handleContinue} />
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: Spacing.one,
  },
  input: {
    fontFamily: Fonts.body,
    fontSize: 18,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
  handleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Spacing.two,
    backgroundColor: PaperColors.paperDark,
    // Web only: the ring is drawn here (see handleRowFocused).
    ...Platform.select({ web: { borderWidth: 2, borderColor: 'transparent' } }),
  },
  handleRowFocused: Platform.select({ web: { borderColor: PaperColors.ink } }) ?? {},
  at: {
    fontFamily: Fonts.bodyEmphasis,
    fontSize: 18,
    lineHeight: 24,
    color: PaperColors.mutedText,
    paddingLeft: Spacing.three,
  },
  handleInput: {
    flex: 1,
    minWidth: 0,
    paddingLeft: Spacing.one,
    // React Native Web accepts outlineStyle 'none'; RN's types only list
    // solid/dotted/dashed, hence the cast. Web only.
    ...Platform.select({
      web: {
        outlineStyle: 'none' as TextStyle['outlineStyle'],
        paddingVertical: Spacing.three - 2,
      },
    }),
  },
});
