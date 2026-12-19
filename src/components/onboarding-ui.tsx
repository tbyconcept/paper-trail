// Shared pieces of the first-run screens (welcome, phone, verify and
// src/app/onboarding/*): the frame with Back and the progress dots, the gold
// primary button and the small text link. Same paper, gold and Fraunces as
// the Inbox and hello cards.
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KeyboardScrollView } from '@/components/keyboard-scroll-view';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { PaperColors, Spacing } from '@/constants/theme';
import { useOnboarding } from '@/lib/onboarding';

export const ONBOARDING_STEP_COUNT = 5;

// 44 pt: Apple's minimum tap target.
const MIN_TAP = 44;

export function OnboardingFrame({
  step,
  back,
  scroll = true,
  children,
}: {
  // 1-5 for phone, code, name and handle, home city, first flight; the
  // welcome screen has no dots.
  step?: number;
  // Where Back goes; omit to hide Back.
  back?: () => void;
  // False when the content has its own list (the city picker).
  scroll?: boolean;
  children: ReactNode;
}) {
  const { dryRun, setMode } = useOnboarding();

  const body = scroll ? (
    // Keyboard-aware, so a field low on the screen (name and handle, the
    // first-flight message) moves up above the keyboard.
    <KeyboardScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}>
      {children}
    </KeyboardScrollView>
  ) : (
    <View style={styles.fixedContent}>{children}</View>
  );

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        {/* DEV-ONLY(onboarding-replay) */}
        {dryRun ? (
          <View style={styles.dryRun}>
            <ThemedText type="small" style={styles.dryRunText}>
              Dry run: nothing is saved or sent.
            </ThemedText>
            <TextLink
              label="Exit"
              accessibilityLabel="Exit the onboarding dry run"
              onPress={() => {
                router.dismissTo('/settings');
                setMode('off');
              }}
            />
          </View>
        ) : null}

        <View style={styles.topBar}>
          <View style={styles.topSide}>
            {back ? <TextLink label="Back" accessibilityLabel="Back" onPress={back} /> : null}
          </View>
          {step ? <ProgressDots step={step} /> : null}
          <View style={styles.topSide} />
        </View>

        {body}
      </SafeAreaView>
    </ThemedView>
  );
}

function ProgressDots({ step }: { step: number }) {
  return (
    <View
      style={styles.dots}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${ONBOARDING_STEP_COUNT}`}>
      {Array.from({ length: ONBOARDING_STEP_COUNT }, (_, i) => (
        <View
          key={i}
          style={[styles.dot, i + 1 === step && styles.dotCurrent, i + 1 < step && styles.dotDone]}
        />
      ))}
    </View>
  );
}

export function GoldButton({
  label,
  busyLabel,
  busy = false,
  disabled = false,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const inactive = busy || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy }}
      style={({ pressed }) => [styles.button, (pressed || inactive) && styles.buttonDimmed]}>
      <ThemedText type="button" themeColor="onAccent">
        {busy && busyLabel ? busyLabel : label}
      </ThemedText>
    </Pressable>
  );
}

export function TextLink({
  label,
  onPress,
  accessibilityLabel,
  align = 'start',
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  align?: 'start' | 'center';
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={4}
      style={[styles.link, align === 'center' && styles.linkCenter]}>
      <ThemedText type="link">{label}</ThemedText>
    </Pressable>
  );
}

// Back between steps: the previous screen when there is one in the stack,
// otherwise (e.g. after resuming mid-flow) the given step.
export function backTo(fallback: Parameters<typeof router.replace>[0]) {
  return () => (router.canGoBack() ? router.back() : router.replace(fallback));
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
  },
  dryRun: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    marginTop: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.two,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: PaperColors.gold,
  },
  dryRunText: {
    flexShrink: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TAP,
    marginTop: Spacing.two,
  },
  topSide: {
    // Equal sides keep the dots centred whether or not Back shows.
    flexBasis: 72,
    flexShrink: 1,
  },
  dots: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: PaperColors.paperDark,
    borderWidth: 1,
    borderColor: PaperColors.pencil,
  },
  dotDone: {
    backgroundColor: PaperColors.gold,
    borderColor: PaperColors.gold,
  },
  dotCurrent: {
    width: 20,
    backgroundColor: PaperColors.gold,
    borderColor: PaperColors.gold,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.four,
    gap: Spacing.three,
  },
  fixedContent: {
    flex: 1,
    paddingTop: Spacing.four,
    gap: Spacing.two,
  },
  button: {
    backgroundColor: PaperColors.gold,
    borderRadius: Spacing.three,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.four,
    minHeight: MIN_TAP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDimmed: {
    opacity: 0.6,
  },
  link: {
    minHeight: MIN_TAP,
    minWidth: MIN_TAP,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  linkCenter: {
    alignSelf: 'center',
  },
});
