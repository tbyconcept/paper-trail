// Compose's Fold picker: the six folds as swatches (the plane and its
// name), the current one marked. All six are free and fly the same.
import { Pressable, StyleSheet, View } from 'react-native';

import { BottomSheet } from '@/components/bottom-sheet';
import { PaperPlane } from '@/components/paper-plane';
import { FOLD_ART } from '@/components/plane-folds';
import { ThemedText } from '@/components/themed-text';
import { PaperColors, Spacing } from '@/constants/theme';
import { FOLD_IDS, type FoldId } from '@/lib/stationery-core';

export function FoldSheet({
  visible,
  fold,
  onChoose,
  onClose,
}: {
  visible: boolean;
  fold: FoldId;
  onChoose: (fold: FoldId) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} title="Fold" onClose={onClose}>
      <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Fold">
        {FOLD_IDS.map((id) => {
          const chosen = id === fold;
          const { label } = FOLD_ART[id];
          return (
            <Pressable
              key={id}
              onPress={() => onChoose(id)}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: chosen }}
              aria-checked={chosen}
              style={({ pressed }) => [
                styles.swatch,
                chosen && styles.swatchChosen,
                pressed && styles.pressed,
              ]}>
              <PaperPlane width={52} fill={PaperColors.cream} stroke={PaperColors.ink} fold={id} />
              <ThemedText type={chosen ? 'smallBold' : 'small'} style={styles.label}>
                {chosen ? `✓ ${label}` : label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        Every fold flies at the same speed.
      </ThemedText>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  // Three across, on every width.
  swatch: {
    flexGrow: 1,
    flexBasis: '30%',
    minHeight: 88,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: PaperColors.paperDark,
  },
  swatchChosen: {
    borderColor: PaperColors.ink,
    backgroundColor: PaperColors.goldLight,
  },
  label: {
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
