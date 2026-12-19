import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { FoldSheet } from '@/components/fold-sheet';
import { HandwritingCanvas, type StrokeDocument } from '@/components/handwriting-canvas';
import { PaperPlane } from '@/components/paper-plane';
import { FOLD_ART } from '@/components/plane-folds';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Fonts, inkAlpha, PaperColors, Spacing } from '@/constants/theme';
import { useKeyboard } from '@/hooks/use-keyboard';
import { useAuth } from '@/lib/auth-context';
import { loadComposeStyle, saveComposeStyle } from '@/lib/compose-style';
import { DEV_TIME_SCALES } from '@/lib/dev-tools';
import {
  SendLimitExceededError,
  fetchSendOptions,
  sendMessage,
  type DeliveryMode,
  type SendOptions,
} from '@/lib/messages';
import { deliveryFor, DEFAULT_FOLD, type FoldId } from '@/lib/stationery-core';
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
  // D6: the plane's fold, chosen in the Fold sheet from the bar.
  const [fold, setFold] = useState<FoldId>(DEFAULT_FOLD);
  const [foldSheetOpen, setFoldSheetOpen] = useState(false);
  const keyboard = useKeyboard();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();

  // Start from the last fold and delivery this account used on this
  // device, unless the sender has already changed one.
  const choseStyle = useRef(false);
  const userId = profile?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    loadComposeStyle(userId).then((style) => {
      if (cancelled || choseStyle.current) return;
      setFold(style.fold);
      setDeliveryMode(style.delivery);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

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
  // A remembered Express counts only for an account that can use it.
  const delivery = deliveryFor(deliveryMode, expressAvailable);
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
        // D6: the fold from the bar. Pen, ink and paper pickers come later;
        // until then those go out as the defaults (Ballpoint for
        // handwriting, Ink black, Plain).
        stationery: { fold },
        deliveryMode: delivery,
        devTimeScale: devTimeScaleAvailable ? devTimeScale : 1,
      });
      if (userId) void saveComposeStyle(userId, { fold, delivery });
      // from=compose: Tracking's Done then goes to the Inbox.
      router.replace({
        pathname: '/tracking/[messageId]',
        params: { messageId: message.id, from: 'compose' },
      });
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

  function chooseDelivery(next: DeliveryMode) {
    choseStyle.current = true;
    setDeliveryMode(next);
  }

  function openFoldSheet() {
    Keyboard.dismiss();
    setFoldSheetOpen(true);
  }

  function chooseFold(next: FoldId) {
    choseStyle.current = true;
    setFold(next);
    setFoldSheetOpen(false);
  }

  function chooseMode(next: ComposeMode) {
    // Leaving Type mode: put the keyboard away so Handwrite gets the whole
    // screen, exactly as before.
    if (next !== 'typed') Keyboard.dismiss();
    setMode(next);
  }

  const displayName = recipient?.display_name ?? recipient?.handle ?? 'Unknown';
  const isEmpty = mode === 'typed' ? text.trim().length === 0 : strokes === null;

  // Keyboard handling (Type mode). The message area is a ScrollView so a
  // tap outside the input or a drag down puts the keyboard away; Send and
  // the bar sit outside it, and KeyboardAvoidingView (iOS) / the
  // visual-viewport inset (web) lift them and the input above the keyboard.
  // Android resizes the window itself. The bar is the last thing on the
  // screen, so it sits directly on top of the keyboard while typing and at
  // the bottom of the screen otherwise. While the keyboard is up, the
  // delivery description and dev time scale step aside so the input keeps
  // its room on small screens (iPhone SE).
  const typingWithKeyboard = mode === 'typed' && keyboard.visible;

  const deliveryOptions = (
    <>
      {/* The Standard / Express choice itself is in the bar below. */}
      {expressAvailable ? (
        <ThemedView style={styles.optionGroup}>
          <ThemedText type="small" themeColor="textSecondary">
            {delivery === 'standard'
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
          <ThemedView style={styles.scaleGrid} accessibilityRole="radiogroup">
            {DEV_TIME_SCALES.map(({ factor, label }) => (
              <ScaleChip
                key={factor}
                label={label}
                active={devTimeScale === factor}
                onPress={() => setDevTimeScale(factor)}
              />
            ))}
          </ThemedView>
        </ThemedView>
      ) : null}
    </>
  );

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.body,
            Platform.OS === 'web' && keyboard.visible && { paddingBottom: keyboard.height },
          ]}>
          <Pressable style={styles.header} onPress={Keyboard.dismiss} accessible={false}>
            <Pressable onPress={() => router.back()} hitSlop={12}>
              <ThemedText type="link">Cancel</ThemedText>
            </Pressable>
            <ThemedText type="smallBold">To {displayName}</ThemedText>
            <ThemedView />
          </Pressable>

          <ThemedView style={styles.modeToggle}>
            <ModeButton label="Type" active={mode === 'typed'} onPress={() => chooseMode('typed')} />
            <ModeButton
              label="Handwrite"
              active={mode === 'handwritten'}
              onPress={() => chooseMode('handwritten')}
            />
          </ThemedView>

          {mode === 'typed' ? (
            <ScrollView
              style={styles.typedScroll}
              contentContainerStyle={styles.typedContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
              <TextInput
                // The letter is in the letter font; the placeholder (shown
                // only while empty) stays in the interface font.
                style={[styles.input, text.length > 0 && styles.inputLetter]}
                placeholder="Write your message…"
                placeholderTextColor={PaperColors.pencil}
                multiline
                scrollEnabled
                value={text}
                onChangeText={setText}
              />
              {typingWithKeyboard ? null : deliveryOptions}
            </ScrollView>
          ) : (
            <>
              <HandwritingCanvas onChangeStrokes={setStrokes} />
              {deliveryOptions}
            </>
          )}

          {error ? (
            <ThemedText type="small" themeColor="error">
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
            <ThemedText type="button" themeColor="onAccent">
              {sending ? 'Sending…' : 'Send'}
            </ThemedText>
          </Pressable>

          {/* The bar: on top of the keyboard while typing, at the bottom
              otherwise. Pen, Ink and Paper join Fold on the left later. */}
          <ThemedView
            style={[
              styles.bar,
              // The home-indicator inset only matters with the keyboard down.
              { paddingBottom: keyboard.visible ? Spacing.one : Spacing.one + insets.bottom },
            ]}>
            <ThemedView style={styles.barTools}>
              <Pressable
                onPress={openFoldSheet}
                accessibilityRole="button"
                accessibilityLabel={`Fold: ${FOLD_ART[fold].label}`}
                accessibilityHint="Choose the shape of your plane"
                style={({ pressed }) => [styles.barButton, pressed && styles.pressed]}>
                <PaperPlane width={30} fill={PaperColors.cream} stroke={PaperColors.ink} fold={fold} />
                <ThemedText type="small">{FOLD_ART[fold].label}</ThemedText>
              </Pressable>
            </ThemedView>
            {expressAvailable ? (
              <ThemedView style={styles.deliveryToggle} accessibilityRole="radiogroup">
                <DeliveryButton
                  label="Standard"
                  active={delivery === 'standard'}
                  onPress={() => chooseDelivery('standard')}
                />
                <DeliveryButton
                  label="Express"
                  active={delivery === 'express'}
                  onPress={() => chooseDelivery('express')}
                />
              </ThemedView>
            ) : null}
          </ThemedView>
        </KeyboardAvoidingView>
        <FoldSheet
          visible={foldSheetOpen}
          fold={fold}
          onChoose={chooseFold}
          onClose={() => setFoldSheetOpen(false)}
        />
      </SafeAreaView>
    </ThemedView>
  );
}

function ModeButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.modeButtonPressable}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}>
      <ThemedView
        type={active ? 'backgroundSelected' : 'backgroundElement'}
        style={styles.modeButton}>
        <ThemedText type="small">{label}</ThemedText>
      </ThemedView>
    </Pressable>
  );
}

// Standard or Express, in the bar.
function DeliveryButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      aria-checked={active}
      style={({ pressed }) => [styles.deliveryPressable, pressed && styles.pressed]}>
      <ThemedView
        type={active ? 'backgroundSelected' : 'backgroundElement'}
        style={styles.deliveryButton}>
        <ThemedText type={active ? 'smallBold' : 'small'}>{label}</ThemedText>
      </ThemedView>
    </Pressable>
  );
}

// DEV-ONLY(time-scale): one choice in the dev time-scale grid. Two per row
// so every label fits on one line, even on an iPhone SE; the selected one
// gets an ink border, bold label and a check as well as the fill, so it
// doesn't depend on colour alone. No `flex: 1` on the inner view: on native
// that makes its height 0 inside an auto-height row, which is what left
// these as thin blank pills on iPhone.
function ScaleChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.scaleChipPressable, pressed && styles.pressed]}
      accessibilityRole="radio"
      accessibilityLabel={`Dev time scale: ${label}`}
      accessibilityState={{ checked: active }}>
      <ThemedView
        type={active ? 'backgroundSelected' : 'backgroundElement'}
        style={[styles.scaleChip, active && styles.scaleChipActive]}>
        <ThemedText type={active ? 'smallBold' : 'small'} style={styles.scaleChipLabel}>
          {active ? `✓ ${label}` : label}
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
  },
  body: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
  },
  typedScroll: {
    flex: 1,
  },
  typedContent: {
    flexGrow: 1,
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
  scaleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  scaleChipPressable: {
    flexGrow: 1,
    flexBasis: '45%',
  },
  scaleChip: {
    minHeight: 40,
    borderRadius: Spacing.two,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scaleChipActive: {
    borderColor: PaperColors.ink,
  },
  scaleChipLabel: {
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  optionGroup: {
    gap: Spacing.one,
  },
  input: {
    flex: 1,
    // Room for a few lines even when a small screen with the keyboard up
    // leaves little else; longer messages scroll inside the input.
    minHeight: 96,
    fontFamily: Fonts.body,
    fontSize: 18,
    lineHeight: 26,
    textAlignVertical: 'top',
    paddingTop: Spacing.two,
  },
  inputLetter: {
    fontFamily: Fonts.letterFont,
  },
  // The slim bar along the bottom (above the keyboard while typing). Spans
  // the full width: the body's side padding is undone and redone inside.
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    marginHorizontal: -Spacing.four,
    marginTop: -Spacing.one,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.one,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: inkAlpha(0.25),
  },
  barTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    flexShrink: 1,
  },
  barButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
    paddingRight: Spacing.two,
  },
  deliveryToggle: {
    flexDirection: 'row',
    gap: Spacing.one,
  },
  deliveryPressable: {
    minHeight: 44,
    justifyContent: 'center',
  },
  deliveryButton: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
  },
  sendButton: {
    backgroundColor: PaperColors.gold,
    borderRadius: Spacing.three,
    paddingVertical: Spacing.three,
    alignItems: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
});
