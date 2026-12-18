/**
 * Paper Trail design tokens: the one place fonts and colors are defined.
 * Screens use these (directly, or through ThemedText/ThemedView's theme
 * colors), never raw hex values or font names. Single paper palette — the
 * brief does not define a distinct dark-mode variant, so both schemes render
 * the same tokens.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const PaperColors = {
  paper: '#EFE6D3',
  paperDark: '#E2D5B8',
  cream: '#FBF6EA',
  creamDark: '#F6EEDC',
  ink: '#2C3A4A',
  // Muted text (secondary lines, captions, timestamps). 5.9:1 on paper,
  // 5.0:1 on paperDark.
  mutedText: '#5C5648',
  // The app's accent: active tab indicator, primary buttons (white text,
  // 5.7:1), text links (4.5:1 on paper). See Colors.accent below.
  gold: '#8C5E12',
  // Darker gold for small text on cards / paperDark, where gold is only
  // 3.88:1. The closest darker shade of gold (same hue and saturation)
  // that reaches 4.5:1 on paperDark: 4.50:1 there, 5.28:1 on paper. Gold
  // itself stays for buttons, the tab bar indicator and large text.
  goldText: '#7F5510',
  goldLight: '#F0D9A0',
  white: '#FFFFFF',
  // Postal red is NOT a general accent. Keep it to: unread count badges,
  // the red landing ring, "Block" links, "Delete account", the red ink pen
  // color, and the flight card's "flown so far" trail (+ its legend
  // swatch). Error messages use errorText below.
  postalRed: '#B5432E',
  // Darker postal red for small error text only. Same hue as postalRed;
  // the closest shade that reaches 4.5:1 on both backgrounds: 5.30:1 on
  // paper and 4.52:1 on paperDark. #B5432E stays for the graphics and
  // links listed above.
  errorText: '#A13C29',
  // Inbox "Pigeonholes" wall: the inside of a cubby (sits in a paperDark
  // frame), and the second, slightly older-looking plane in a cubby.
  cubby: '#D3C39D',
  creamDeep: '#F3E9D2',
  sky: '#7FA6C4',
  rain: '#56707D',
  // Graphics only (route dots, tree fill, hairlines, placeholders) -- too
  // light for text; text uses mutedText.
  pencil: '#9C9280',
  // Thermal (warm updraft) marker on the flight card. Same hue as gold;
  // kept distinct from the red "flown so far" trail by color *and* shape
  // (a chevron). 3.88:1 against paperDark.
  updraft: '#8C5E12',
} as const;

export const Colors = {
  light: {
    text: PaperColors.ink,
    background: PaperColors.paper,
    backgroundElement: PaperColors.paperDark,
    backgroundSelected: PaperColors.sky,
    textSecondary: PaperColors.mutedText,
    accent: PaperColors.gold,
    // Small gold text on cards (backgroundElement / paperDark).
    accentOnCard: PaperColors.goldText,
    onAccent: PaperColors.white,
    // Error messages (small text).
    error: PaperColors.errorText,
  },
  dark: {
    text: PaperColors.ink,
    background: PaperColors.paper,
    backgroundElement: PaperColors.paperDark,
    backgroundSelected: PaperColors.sky,
    textSecondary: PaperColors.mutedText,
    accent: PaperColors.gold,
    // Small gold text on cards (backgroundElement / paperDark).
    accentOnCard: PaperColors.goldText,
    onAccent: PaperColors.white,
    // Error messages (small text).
    error: PaperColors.errorText,
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

// Family names as registered by @expo-google-fonts/* via useFonts() in the
// root layout — same name works across iOS, Android, and web.
//   display (Fraunces 700): headings, titles, buttons, the small uppercase
//     labels, count badges.
//   bodyEmphasis (Fraunces 600): emphasized text -- names, statuses, the
//     bold line of a row.
//   body (Fraunces 400): reading text -- body, times, handles, ETAs,
//     placeholders, error messages, text inputs.
//   letterFont: the body of a typed letter (the Compose text box and the
//     message reader), plus the digit-entry fields (phone number and
//     verification code, placeholders included), where Fraunces' old-style
//     figures read badly. Change this one line to switch them all.
export const Fonts = {
  display: 'Fraunces_700Bold',
  bodyEmphasis: 'Fraunces_600SemiBold',
  body: 'Fraunces_400Regular',
  letterFont: 'CourierPrime_400Regular',
} as const;

// Letter-spacing for the small uppercase labels ("PAPER TRAIL", "ON THE
// WAY", "NEW HELLO"), in px at 12px. Fraunces is wider and has finer
// hairlines than Courier Prime, so these are tighter than before
// (0.16em / 0.12em) to keep the letters crisp.
export const LabelSpacing = {
  kicker: 12 * 0.1,
  section: 12 * 0.08,
} as const;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
// The web tab bar (app-tabs.web.tsx) is a floating pill overlaid on top of the
// screen rather than a native bottom bar, so tab screens need top clearance
// on web only.
export const WebTopTabInset = Platform.select({ web: 88 }) ?? 0;
export const MaxContentWidth = 800;

// Ink (navy) at a given opacity, for hairlines and dashed outlines.
export function inkAlpha(alpha: number): string {
  return `rgba(44, 58, 74, ${alpha})`;
}
