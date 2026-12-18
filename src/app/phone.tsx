import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { GoldButton, OnboardingFrame, backTo } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { useOnboarding } from '@/lib/onboarding';
import { friendlyAuthError } from '@/lib/onboarding-core';
import { supabase } from '@/lib/supabase';

function isPlausiblePhone(value: string) {
  return /^\+[1-9]\d{7,14}$/.test(value.trim());
}

// First-run step 2 (dot 1). Same behavior as before: sends a one-time code
// by SMS, then opens the code step.
export default function PhoneScreen() {
  const { dryRun } = useOnboarding();
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleContinue() {
    const trimmed = phone.trim();
    if (!isPlausiblePhone(trimmed)) {
      setError('Enter a full phone number with country code, e.g. +15551234567');
      return;
    }
    setError(null);
    // DEV-ONLY(onboarding-replay): no SMS in a dry run.
    if (!dryRun) {
      setSending(true);
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone: trimmed });
      setSending(false);
      if (otpError) {
        setError(friendlyAuthError('send_code', otpError));
        return;
      }
    }
    router.push({ pathname: '/verify', params: { phone: trimmed } });
  }

  return (
    <OnboardingFrame step={1} back={backTo('/welcome')}>
      <ThemedText type="title" accessibilityRole="header">
        Your phone number
      </ThemedText>
      <ThemedText themeColor="textSecondary">We&rsquo;ll text you a code to sign in.</ThemedText>

      <TextInput
        style={styles.input}
        placeholder="+1 555 123 4567"
        placeholderTextColor={PaperColors.pencil}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel"
        autoFocus
        value={phone}
        onChangeText={setPhone}
        onSubmitEditing={handleContinue}
        accessibilityLabel="Phone number, with country code"
      />

      {error ? (
        <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
          {error}
        </ThemedText>
      ) : null}

      <GoldButton
        label="Send code"
        busyLabel="Sending code…"
        busy={sending}
        onPress={handleContinue}
      />
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  input: {
    // Digits are typed here: letterFont has even, lining figures.
    fontFamily: Fonts.letterFont,
    fontSize: 18,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
});
