// A sheet that slides up from the bottom over a dimmed screen: the
// Compose pickers (Fold now; Pen, Ink and Paper later). Tap outside it,
// Done, or the Android back button to close it.
import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { Fonts, inkAlpha, MaxContentWidth, PaperColors, Spacing } from '@/constants/theme';

// 44 pt: Apple's minimum tap target.
const MIN_TAP = 44;

export function BottomSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.root}>
        {/* The dimmed screen above the sheet: tap to close. Hidden from
            VoiceOver, which uses Done. */}
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}
          accessibilityViewIsModal>
          <View style={styles.header}>
            <ThemedText style={styles.title} accessibilityRole="header">
              {title}
            </ThemedText>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              style={styles.done}>
              <ThemedText type="link">Done</ThemedText>
            </Pressable>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: inkAlpha(0.35),
  },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    backgroundColor: PaperColors.paper,
    borderTopLeftRadius: Spacing.four,
    borderTopRightRadius: Spacing.four,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TAP,
  },
  title: {
    fontFamily: Fonts.display,
    fontSize: 22,
    lineHeight: 28,
  },
  done: {
    minHeight: MIN_TAP,
    minWidth: MIN_TAP,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
});
