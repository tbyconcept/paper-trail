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
import { LetterPaper } from '@/components/letter-paper';
import { PaperPlane } from '@/components/paper-plane';
import { FOLD_ART } from '@/components/plane-folds';
import {
  NoticeSheet,
  StationeryPreview,
  StationerySheet,
  stationeryLabel,
  type PickerKind,
} from '@/components/stationery-sheet';
import { Chevron, InkDot } from '@/components/stationery-swatches';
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
import {
  composeInk,
  composeStationery,
  DEFAULT_COMPOSE_STYLE,
  deliveryFor,
  isLocked,
  letterLook,
  type FoldId,
  type FreeInk,
  type FreePaper,
  type FreePen,
} from '@/lib/stationery-core';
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
  // D6: the letter's stationery, chosen from the bar. ink is the last
  // ink picked (never graphite): Pencil writes in graphite whatever it is,
  // and switching back to another pen brings it back.
  const [pen, setPen] = useState<FreePen>(DEFAULT_COMPOSE_STYLE.pen);
  const [ink, setInk] = useState<FreeInk>(DEFAULT_COMPOSE_STYLE.ink);
  const [paper, setPaper] = useState<FreePaper>(DEFAULT_COMPOSE_STYLE.paper);
  const [fold, setFold] = useState<FoldId>(DEFAULT_COMPOSE_STYLE.fold);
  // The open sheet, if any: a picker, or Graphite's one-line note.
  const [sheet, setSheet] = useState<PickerKind | 'fold' | 'graphite' | null>(null);
  // How far the typed text has scrolled inside its box (Lined paper's
  // rules move with it).
  const [typedScrollY, setTypedScrollY] = useState(0);
  const keyboard = useKeyboard();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();

  // Start from the last pen, ink, paper, fold and delivery this account
  // used on this device, unless the sender has already changed one.
  const choseStyle = useRef(false);
  const userId = profile?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    loadComposeStyle(userId).then((style) => {
      if (cancelled || choseStyle.current) return;
      setPen(style.pen);
      setInk(style.ink);
      setPaper(style.paper);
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
  const style = { pen, ink, paper, fold, delivery };
  // What the letter looks like as it's written: the same rules the reader
  // uses (letterLook), so Compose shows what the recipient will see.
  const look = letterLook({ contentType: mode, pen, ink: composeInk(mode, style), paper, fold });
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
        // D6: the choices from the bar (typed letters send no pen; Pencil
        // sends graphite).
        stationery: composeStationery(mode, style),
        deliveryMode: delivery,
        devTimeScale: devTimeScaleAvailable ? devTimeScale : 1,
      });
      if (userId) void saveComposeStyle(userId, style);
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

  function openSheet(next: PickerKind | 'fold' | 'graphite') {
    Keyboard.dismiss();
    setSheet(next);
  }

  function chooseFold(next: FoldId) {
    choseStyle.current = true;
    setFold(next);
    setSheet(null);
  }

  // From the Pen, Ink and Paper sheets. Locked (Shop) ids never get here:
  // the sheet shows "Coming soon" instead; the check is belt and braces.
  function chooseStationery(kind: PickerKind, id: string) {
    if (isLocked(kind, id)) return;
    choseStyle.current = true;
    if (kind === 'pen') setPen(id as FreePen);
    else if (kind === 'ink' && id !== 'graphite') setInk(id as FreeInk);
    else if (kind === 'paper') setPaper(id as FreePaper);
    setSheet(null);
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
              {/* The letter's paper, with the text in its ink. */}
              <LetterPaper
                paper={look.paper}
                paperColor={look.paperColor}
                lineHeight={INPUT_LINE_HEIGHT}
                firstLineTop={Spacing.two}
                scrollY={typedScrollY}
                style={styles.paper}>
                <TextInput
                  // The letter is in the letter font; the placeholder (shown
                  // only while empty) stays in the interface font.
                  style={[
                    styles.input,
                    { color: look.inkColor },
                    text.length > 0 && styles.inputLetter,
                  ]}
                  placeholder="Write your message…"
                  placeholderTextColor={PaperColors.mutedText}
                  multiline
                  scrollEnabled
                  value={text}
                  onChangeText={setText}
                  onScroll={(e) => setTypedScrollY(e.nativeEvent.contentOffset.y)}
                />
              </LetterPaper>
              {typingWithKeyboard ? null : deliveryOptions}
            </ScrollView>
          ) : (
            <>
              <HandwritingCanvas
                onChangeStrokes={setStrokes}
                penColor={look.inkColor}
                pen={look.pen}
                paper={look.paper}
              />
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
              otherwise. Pen (Handwrite only), Ink, Paper and Fold; it
              scrolls sideways if they don't all fit. Standard / Express,
              for accounts that can use Express, gets its own line so it
              is never pushed out of view. */}
          <ThemedView
            style={[
              styles.bar,
              // The home-indicator inset only matters with the keyboard down.
              { paddingBottom: keyboard.visible ? Spacing.one : Spacing.one + insets.bottom },
            ]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.barTools}>
              {mode === 'handwritten' ? (
                <BarButton
                  caption="Pen"
                  label={stationeryLabel('pen', pen)}
                  onPress={() => openSheet('pen')}
                  preview={<StationeryPreview kind="pen" id={pen} ink={ink} size={24} />}
                />
              ) : null}
              <BarButton
                caption="Ink"
                label={stationeryLabel('ink', look.ink)}
                hint={look.ink === 'graphite' ? 'Pencil always writes in graphite' : undefined}
                onPress={() => openSheet(look.ink === 'graphite' ? 'graphite' : 'ink')}
                preview={<InkDot ink={look.ink} size={18} />}
              />
              <BarButton
                caption="Paper"
                label={stationeryLabel('paper', paper)}
                onPress={() => openSheet('paper')}
                preview={<StationeryPreview kind="paper" id={paper} ink={ink} size={24} />}
              />
              <BarButton
                caption="Fold"
                label={FOLD_ART[fold].label}
                hint="Choose the shape of your plane"
                onPress={() => openSheet('fold')}
                preview={
                  <PaperPlane width={28} fill={PaperColors.cream} stroke={PaperColors.ink} fold={fold} />
                }
              />
            </ScrollView>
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
          visible={sheet === 'fold'}
          fold={fold}
          onChoose={chooseFold}
          onClose={() => setSheet(null)}
        />
        {(['pen', 'ink', 'paper'] as const).map((kind) => (
          <StationerySheet
            key={kind}
            kind={kind}
            visible={sheet === kind}
            value={kind === 'pen' ? pen : kind === 'ink' ? ink : paper}
            ink={ink}
            onChoose={(id) => chooseStationery(kind, id)}
            onClose={() => setSheet(null)}
          />
        ))}
        <NoticeSheet
          visible={sheet === 'graphite'}
          title="Graphite"
          line="Pencil always writes in graphite."
          onClose={() => setSheet(null)}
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

// One of the bar's buttons: a preview of the current choice, a small
// caption above its name, and a chevron (it opens a sheet).
function BarButton({
  caption,
  label,
  preview,
  hint,
  onPress,
}: {
  caption: string;
  label: string;
  preview: React.ReactNode;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${caption}: ${label}`}
      accessibilityHint={hint}
      style={({ pressed }) => [styles.barButton, pressed && styles.pressed]}>
      {preview}
      <ThemedView style={styles.barText}>
        <ThemedText themeColor="textSecondary" style={styles.barCaption}>
          {caption}
        </ThemedText>
        <ThemedText type="small" numberOfLines={1}>
          {label}
        </ThemedText>
      </ThemedView>
      <Chevron />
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

// The typed letter's line height; Lined paper's rules use the same.
const INPUT_LINE_HEIGHT = 26;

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
  // The letter's paper under the typed text.
  paper: {
    flex: 1,
    minHeight: 96,
    borderRadius: Spacing.three,
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    // Room for a few lines even when a small screen with the keyboard up
    // leaves little else; longer messages scroll inside the input.
    minHeight: 96,
    fontFamily: Fonts.body,
    fontSize: 18,
    lineHeight: INPUT_LINE_HEIGHT,
    textAlignVertical: 'top',
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  inputLetter: {
    fontFamily: Fonts.letterFont,
  },
  // The slim bar along the bottom (above the keyboard while typing). Spans
  // the full width: the body's side padding is undone and redone inside.
  bar: {
    gap: Spacing.one,
    marginHorizontal: -Spacing.four,
    marginTop: -Spacing.one,
    paddingTop: Spacing.one,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: inkAlpha(0.25),
  },
  barTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingHorizontal: Spacing.three,
  },
  barButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
    borderRadius: Spacing.two,
  },
  barText: {
    backgroundColor: 'transparent',
  },
  barCaption: {
    fontSize: 11,
    lineHeight: 13,
  },
  deliveryToggle: {
    flexDirection: 'row',
    gap: Spacing.one,
    paddingHorizontal: Spacing.four,
  },
  deliveryPressable: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  deliveryButton: {
    alignItems: 'center',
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
