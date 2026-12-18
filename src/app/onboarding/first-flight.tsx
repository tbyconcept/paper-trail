import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { GoldButton, OnboardingFrame, TextLink, backTo } from '@/components/onboarding-ui';
import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth-context';
import { SendLimitExceededError, sendMessage } from '@/lib/messages';
import { useOnboarding } from '@/lib/onboarding';

const PRACTICE_MAX_LENGTH = 140;

// First-run step 6 (dot 5): a practice plane to yourself, through the
// normal send path (send_message delivers a plane to yourself at once, with
// the 5-minute minimum flight). It counts as one of the day's free sends,
// like any send. Optional: the profile is already complete here.
export default function OnboardingFirstFlightScreen() {
  const { session } = useAuth();
  const { dryRun, setMode } = useOnboarding();
  const [text, setText] = useState('Hello, future me.');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Leave onboarding for the Inbox, optionally with a flight open on top of
  // it, so both Done and the back gesture there land on the Inbox. Navigate
  // first, then turn the mode off: the onboarding screens close once it is.
  function finish(messageId?: string) {
    if (router.canDismiss()) router.dismissAll();
    router.replace('/inbox');
    if (messageId) {
      router.push({
        pathname: '/tracking/[messageId]',
        params: { messageId, from: 'onboarding' },
      });
    }
    setMode('off');
  }

  async function handleSend() {
    const body = text.trim();
    if (body.length === 0) {
      setError('Write a few words first.');
      return;
    }
    setError(null);
    // DEV-ONLY(onboarding-replay): nothing is sent in a dry run.
    if (dryRun || !session) {
      finish();
      return;
    }
    setSending(true);
    try {
      const message = await sendMessage({
        recipientId: session.user.id,
        contentType: 'typed',
        contentText: body,
      });
      finish(message.id);
    } catch (err) {
      setSending(false);
      setError(
        err instanceof SendLimitExceededError
          ? 'You’ve used today’s free planes. Skip for now and try again tomorrow.'
          : 'Your plane didn’t take off. Check your connection and try again, or skip for now.',
      );
    }
  }

  return (
    <OnboardingFrame step={5} back={backTo('/onboarding/city')}>
      <ThemedText type="title" accessibilityRole="header">
        Your first flight
      </ThemedText>
      <ThemedText themeColor="textSecondary">
        Planes fly at about 12 mph, so a letter across the country takes days.
      </ThemedText>
      <ThemedText themeColor="textSecondary">
        A practice plane to yourself lands in about five minutes.
      </ThemedText>

      <View style={styles.field}>
        <ThemedText type="smallBold" nativeID="practiceLabel">
          Send yourself a practice plane
        </ThemedText>
        <TextInput
          style={styles.input}
          multiline
          maxLength={PRACTICE_MAX_LENGTH}
          value={text}
          onChangeText={setText}
          placeholder="Hello, future me."
          placeholderTextColor={PaperColors.pencil}
          accessibilityLabel="Practice plane message"
          accessibilityLabelledBy="practiceLabel"
        />
      </View>

      {error ? (
        <ThemedText type="small" themeColor="error" accessibilityLiveRegion="polite">
          {error}
        </ThemedText>
      ) : null}

      <View style={styles.actions}>
        <GoldButton
          label="Send"
          busyLabel="Sending…"
          busy={sending}
          onPress={handleSend}
          accessibilityLabel="Send the practice plane to yourself"
        />
        <TextLink label="Skip for now" align="center" onPress={() => finish()} />
      </View>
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
    lineHeight: 26,
    minHeight: 88,
    textAlignVertical: 'top',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: PaperColors.paperDark,
  },
  actions: {
    gap: Spacing.one,
  },
});
