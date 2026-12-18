import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { GoldButton, OnboardingFrame, TextLink, backTo } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { useOnboarding } from '@/lib/onboarding';
import { friendlyAuthError } from '@/lib/onboarding-core';
import { supabase } from '@/lib/supabase';

// First-run step 3 (dot 2). Same behavior as before: verifies the code,
// resends it, or goes back to change the number. On success the root
// layout's guards see the new session and move on (to the next onboarding
// step for a new account, to the Inbox for a complete one).
export default function VerifyScreen() {
  const { phone } = useLocalSearchParams<{ phone: string }>();
  const { dryRun } = useOnboarding();
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function handleVerify() {
    if (code.trim().length < 6) {
      setError('Enter the 6-digit code we texted you.');
      return;
    }
    setError(null);
    setNote(null);
    // DEV-ONLY(onboarding-replay): already signed in; just go on.
    if (dryRun) {
      router.push('/onboarding/profile');
      return;
    }
    setVerifying(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      phone,
      token: code.trim(),
      type: 'sms',
    });
    setVerifying(false);
    if (verifyError) {
      setError(friendlyAuthError('verify', verifyError));
    }
  }

  async function handleResend() {
    setError(null);
    setNote(null);
    if (!dryRun) {
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone });
      if (otpError) {
        setError(friendlyAuthError('send_code', otpError));
        return;
      }
    }
    setNote('We sent a new code.');
  }

  return (
    <OnboardingFrame step={2} back={backTo('/phone')}>
      <ThemedText type="title" accessibilityRole="header">
        Enter code
      </ThemedText>
      <ThemedText themeColor="textSecondary">Sent to {phone}</ThemedText>

      <TextInput
        style={styles.input}
        placeholder="123456"
        placeholderTextColor={PaperColors.pencil}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        autoFocus
        value={code}
        onChangeText={setCode}
        onSubmitEditing={handleVerify}
        accessibilityLabel="6-digit code"
      />

      {error ? (
        <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
          {error}
        </ThemedText>
      ) : null}
      {note ? (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          {note}
        </ThemedText>
      ) : null}

      <GoldButton label="Verify" busyLabel="Verifying…" busy={verifying} onPress={handleVerify} />

      <View style={styles.links}>
        <TextLink label="Resend code" align="center" onPress={handleResend} />
        <TextLink label="Change number" align="center" onPress={backTo('/phone')} />
      </View>
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  input: {
    // Digits are typed here: letterFont has even, lining figures.
    fontFamily: Fonts.letterFont,
    fontSize: 24,
    letterSpacing: 4,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
  links: {
    alignItems: 'center',
  },
});
