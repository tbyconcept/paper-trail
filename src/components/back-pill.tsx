// The app's back button: a gold pill with a cream chevron and "Back", used
// by every pushed screen through the root Stack's screenOptions
// (backPillOptions below) -- never added per screen.
//
// iOS: passed as a custom left header item with hidesSharedBackground, so
// iOS 26 draws no Liquid Glass bubble behind or around it (a plain
// headerLeft would sit inside one). A custom left item replaces the system
// back button; the left-edge swipe-back keeps working because
// react-native-screens makes itself the delegate of the navigation
// controller's interactivePopGestureRecognizer (RNSScreenStack.mm), so the
// gesture depends on gestureEnabled, not on the button.
// Web / Android: the same pill through headerLeft.
import { router } from 'expo-router';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router/native-stack';

import { ThemedText } from '@/components/themed-text';
import { Fonts, PaperColors, Spacing } from '@/constants/theme';

export function BackPill() {
  return (
    <Pressable
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={4}
      style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
      <View style={styles.chevron} importantForAccessibility="no" accessible={false} />
      <ThemedText style={styles.label} importantForAccessibility="no">
        Back
      </ThemedText>
    </Pressable>
  );
}

// Spread into the root Stack's screenOptions. Shown only when the screen
// can go back, so screens with no back stay as they are.
export const backPillOptions: Pick<
  NativeStackNavigationOptions,
  'headerLeft' | 'unstable_headerLeftItems' | 'headerBackTitle'
> = {
  // Long-press menus and any system fallback still say "Back", never a
  // route name like "(tabs)".
  headerBackTitle: 'Back',
  headerLeft: ({ canGoBack }) => (canGoBack ? <BackPill /> : null),
  ...(Platform.OS === 'ios'
    ? {
        unstable_headerLeftItems: ({ canGoBack }) =>
          canGoBack ? [{ type: 'custom', element: <BackPill />, hidesSharedBackground: true }] : [],
      }
    : null),
};

// iOS modal sheets (Add contact, Shop) open with no back button and close
// with their own Done / Close or a swipe down; keep them that way. (The
// stack still counts a modal as "can go back", so the pill would appear.)
export const noBackPillOnIOSModal: Pick<NativeStackNavigationOptions, 'unstable_headerLeftItems'> =
  Platform.OS === 'ios' ? { unstable_headerLeftItems: () => [] } : {};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
    minWidth: 44,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.three + Spacing.one,
    borderRadius: Spacing.three,
    backgroundColor: PaperColors.gold,
    // The web/Android header puts a custom left view flush at the edge and
    // against the title; the iOS bar adds its own margins.
    ...Platform.select({
      web: { marginLeft: Spacing.three, marginRight: Spacing.two },
      android: { marginRight: Spacing.two },
    }),
  },
  pressed: {
    opacity: 0.75,
  },
  // A drawn chevron (two borders of a rotated square), so it doesn't
  // depend on a font glyph.
  chevron: {
    width: 9,
    height: 9,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderColor: PaperColors.cream,
    transform: [{ rotate: '45deg' }],
    marginLeft: 3,
  },
  label: {
    fontFamily: Fonts.bodyEmphasis,
    fontSize: 16,
    lineHeight: 20,
    color: PaperColors.cream,
  },
});
