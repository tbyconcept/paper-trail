import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HandwritingCanvas, type StrokeDocument } from '@/components/handwriting-canvas';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';
import { DEV_TIME_SCALES } from '@/lib/dev-tools';
import {
  SendLimitExceededError,
  fetchSendOptions,
  sendMessage,
  type DeliveryMode,
  type SendOptions,
} from '@/lib/messages';
import { supabase } from '@/lib/supabase';

type ComposeMode = 'typed' | 'handwritten';
type RecipientProfile = { handle: string | null; display_name: string | null };

export default function ComposeScreen() {
  const { contactId } = useLocalSearchParams<{ contactId: string }>();
  const [recipient, setRecipient] = useState<RecipientProfile | null>(null);
  const [mode, setMode] = useState<ComposeMode>('typed');
  const [text, setText] = useState('');
  const [strokes, setStrokes] = useState<StrokeDocument | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Express (and the dev time scale) are shown only to accounts the server
  // says may use them: dev_testers for now, a paid per-send option from
  // step 11. send_message enforces this regardless of what's shown.
  const [sendOptions, setSendOptions] = useState<SendOptions | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('standard');
  // DEV-ONLY(time-scale)
  const [devTimeScale, setDevTimeScale] = useState(1);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('profiles')
      .select('handle, display_name')
      .eq('id', contactId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setRecipient(data);
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  useEffect(() => {
    let cancelled = false;
    fetchSendOptions().then(
      (options) => {
        if (!cancelled) setSendOptions(options);
      },
      // No options means Standard only, which always works.
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const expressAvailable = sendOptions?.expressAvailable === true;
  // DEV-ONLY(time-scale): debug builds and dev testers only.
  const devTimeScaleAvailable = __DEV__ && sendOptions?.devTimeScaleAvailable === true;

  async function handleSend() {
    setError(null);
    setSending(true);
    try {
      const message = await sendMessage({
        recipientId: contactId,
        contentType: mode,
        contentText: mode === 'typed' ? text.trim() : undefined,
        contentStrokes: mode === 'handwritten' ? (strokes ?? undefined) : undefined,
        penColor: mode === 'handwritten' ? PaperColors.ink : undefined,
        deliveryMode: expressAvailable ? deliveryMode : 'standard',
        devTimeScale: devTimeScaleAvailable ? devTimeScale : 1,
      });
      router.replace({ pathname: '/tracking/[messageId]', params: { messageId: message.id } });
    } catch (err) {
      if (err instanceof SendLimitExceededError) {
        router.push('/paywall');
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not send — try again.');
    } finally {
      setSending(false);
    }
  }

  const displayName = recipient?.display_name ?? recipient?.handle ?? 'Unknown';
  const isEmpty = mode === 'typed' ? text.trim().length === 0 : strokes === null;

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <ThemedView style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <ThemedText type="link">Cancel</ThemedText>
          </Pressable>
          <ThemedText type="smallBold">To {displayName}</ThemedText>
          <ThemedView />
        </ThemedView>

        <ThemedView style={styles.modeToggle}>
          <ModeButton label="Type" active={mode === 'typed'} onPress={() => setMode('typed')} />
          <ModeButton
            label="Handwrite"
            active={mode === 'handwritten'}
            onPress={() => setMode('handwritten')}
          />
        </ThemedView>

        {mode === 'typed' ? (
          <TextInput
            style={styles.input}
            placeholder="Write your message…"
            placeholderTextColor={PaperColors.pencil}
            multiline
            value={text}
            onChangeText={setText}
          />
        ) : (
          <HandwritingCanvas onChangeStrokes={setStrokes} />
        )}

        {expressAvailable ? (
          <ThemedView style={styles.optionGroup}>
            <ThemedView style={styles.modeToggle} accessibilityRole="radiogroup">
              <ModeButton
                label="Standard"
                active={deliveryMode === 'standard'}
                onPress={() => setDeliveryMode('standard')}
              />
              <ModeButton
                label="Express"
                active={deliveryMode === 'express'}
                onPress={() => setDeliveryMode('express')}
              />
            </ThemedView>
            <ThemedText type="small" themeColor="textSecondary">
              {deliveryMode === 'standard'
                ? 'Flies at 12 mph: across town in minutes, across the country in days.'
                : 'Arrives in under 12 minutes, however far. (Testing: dev accounts only.)'}
            </ThemedText>
          </ThemedView>
        ) : null}

        {/* DEV-ONLY(time-scale): stripped from release builds by __DEV__;
            the server refuses any account not in dev_testers. */}
        {devTimeScaleAvailable ? (
          <ThemedView style={styles.optionGroup}>
            <ThemedText type="small" themeColor="textSecondary">
              Dev time scale
            </ThemedText>
            <ThemedView style={styles.modeToggle}>
              {DEV_TIME_SCALES.map(({ factor, label }) => (
                <ModeButton
                  key={factor}
                  label={label}
                  active={devTimeScale === factor}
                  onPress={() => setDevTimeScale(factor)}
                  compact
                />
              ))}
            </ThemedView>
          </ThemedView>
        ) : null}

        {error ? (
          <ThemedText type="small" themeColor="accent">
            {error}
          </ThemedText>
        ) : null}

        <Pressable
          onPress={handleSend}
          disabled={sending || isEmpty}
          style={({ pressed }) => [
            styles.sendButton,
            (pressed || sending || isEmpty) && styles.sendButtonDisabled,
          ]}>
          <ThemedText type="smallBold" themeColor="background">
            {sending ? 'Sending…' : 'Send'}
          </ThemedText>
        </Pressable>
      </SafeAreaView>
    </ThemedView>
  );
}

function ModeButton({
  label,
  active,
  onPress,
  compact = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  compact?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.modeButtonPressable}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}>
      <ThemedView
        type={active ? 'backgroundSelected' : 'backgroundElement'}
        style={[styles.modeButton, compact && styles.modeButtonCompact]}>
        <ThemedText type="small" style={compact ? styles.compactLabel : undefined}>
          {label}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Spacing.two,
  },
  modeToggle: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  modeButtonPressable: {
    flex: 1,
  },
  modeButton: {
    paddingVertical: Spacing.two,
    alignItems: 'center',
    borderRadius: Spacing.two,
  },
  modeButtonCompact: {
    paddingHorizontal: Spacing.one,
    justifyContent: 'center',
    flex: 1,
  },
  compactLabel: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  optionGroup: {
    gap: Spacing.one,
  },
  input: {
    flex: 1,
    fontFamily: Fonts.body,
    fontSize: 18,
    lineHeight: 26,
    textAlignVertical: 'top',
    paddingTop: Spacing.two,
  },
  sendButton: {
    backgroundColor: PaperColors.postalRed,
    borderRadius: Spacing.three,
    paddingVertical: Spacing.three,
    alignItems: 'center',
    marginBottom: Spacing.three,
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
});
