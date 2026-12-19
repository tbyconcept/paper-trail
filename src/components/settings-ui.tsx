// Building blocks for the Settings screens: a section (small uppercase
// label + a paper-dark card) and a 44pt row inside it.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type AccessibilityRole } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Fonts, LabelSpacing, PaperColors, Spacing, inkAlpha } from '@/constants/theme';

export const MIN_TAP = 44;

export function SettingsSection({
  label,
  children,
  flush = false,
}: {
  label: string;
  children: ReactNode;
  // Rows bring their own padding; plain content gets the card's.
  flush?: boolean;
}) {
  return (
    <View style={styles.section}>
      <ThemedText style={styles.label} accessibilityRole="header">
        {label.toUpperCase()}
      </ThemedText>
      <View style={[styles.card, flush && styles.cardFlush]}>{children}</View>
    </View>
  );
}

// A hairline between rows in one card.
export function RowDivider() {
  return <View style={styles.divider} />;
}

export function SettingsRow({
  title,
  detail,
  value,
  onPress,
  tone = 'ink',
  chevron = false,
  accessibilityLabel,
  accessibilityRole,
  accessibilityHint,
}: {
  title: string;
  detail?: string;
  // Right-hand text, e.g. "Coming soon".
  value?: string;
  onPress?: () => void;
  // gold: a link-like action; red: destructive.
  tone?: 'ink' | 'gold' | 'red';
  chevron?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityHint?: string;
}) {
  const color =
    tone === 'gold'
      ? PaperColors.goldText
      : tone === 'red'
        ? PaperColors.errorText
        : PaperColors.ink;
  const content = (
    <>
      <View style={styles.rowText}>
        <ThemedText type="smallBold" style={{ color }}>
          {title}
        </ThemedText>
        {detail ? (
          <ThemedText type="small" themeColor="textSecondary">
            {detail}
          </ThemedText>
        ) : null}
      </View>
      {value ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.value}>
          {value}
        </ThemedText>
      ) : null}
      {chevron ? (
        <ThemedText style={styles.chevron} importantForAccessibility="no" accessible={false}>
          ›
        </ThemedText>
      ) : null}
    </>
  );
  if (!onPress) {
    return (
      <View
        style={styles.row}
        accessible
        accessibilityLabel={
          accessibilityLabel ?? [title, detail, value].filter(Boolean).join(', ')
        }>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole ?? 'button'}
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {content}
    </Pressable>
  );
}

// A small gold text action, at least 44x44.
export function CardLink({
  label,
  onPress,
  accessibilityLabel,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.link, (pressed || disabled) && styles.pressed]}>
      <ThemedText type="smallBold" themeColor="accentOnCard">
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: Spacing.four,
  },
  label: {
    fontFamily: Fonts.display,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: LabelSpacing.section,
    color: PaperColors.mutedText,
    marginBottom: Spacing.two,
  },
  card: {
    backgroundColor: PaperColors.paperDark,
    borderRadius: Spacing.two + Spacing.one,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  cardFlush: {
    paddingHorizontal: 0,
    paddingVertical: Spacing.one,
    gap: 0,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: inkAlpha(0.18),
    marginHorizontal: Spacing.three,
  },
  row: {
    minHeight: MIN_TAP + Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  value: {
    flexShrink: 0,
  },
  chevron: {
    fontFamily: Fonts.body,
    fontSize: 22,
    lineHeight: 24,
    color: PaperColors.mutedText,
  },
  pressed: {
    opacity: 0.6,
  },
  link: {
    minHeight: MIN_TAP,
    minWidth: MIN_TAP,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
});
