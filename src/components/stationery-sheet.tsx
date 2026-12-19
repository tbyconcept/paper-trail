// Compose's Pen, Ink and Paper pickers: free swatches first, then an "In
// the Shop" divider and the paid ones with a lock. A locked swatch never
// selects anything: it shows "Coming soon in the Shop." in the same sheet
// (Done goes back to the swatches). Paid items are locked for everyone,
// dev testers included, until the Shop and their renderers exist.
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { BottomSheet } from '@/components/bottom-sheet';
import { InkDot, LockIcon, PaperChip, PenGlyph } from '@/components/stationery-swatches';
import { ThemedText } from '@/components/themed-text';
import { inkAlpha, PaperColors, Spacing } from '@/constants/theme';
import { pickerChoices, STATIONERY_LABELS, type InkId, type PaperId } from '@/lib/stationery-core';

export type PickerKind = 'pen' | 'ink' | 'paper';

const TITLES: Record<PickerKind, string> = { pen: 'Pen', ink: 'Ink', paper: 'Paper' };

export const COMING_SOON_TITLE = 'Coming soon in the Shop.';
export const COMING_SOON_LINE = 'This one will be for sale when the Shop opens.';

export function stationeryLabel(kind: PickerKind, id: string): string {
  return (STATIONERY_LABELS[kind] as Record<string, string>)[id] ?? id;
}

export function StationeryPreview({
  kind,
  id,
  ink,
  size,
}: {
  kind: PickerKind;
  id: string;
  ink: InkId;
  size: number;
}) {
  if (kind === 'pen') return <PenGlyph pen={id} ink={ink} size={size} />;
  if (kind === 'ink') return <InkDot ink={id as InkId} size={size * 0.8} />;
  return <PaperChip paper={id as PaperId} size={size} />;
}

export function StationerySheet({
  kind,
  visible,
  value,
  ink,
  onChoose,
  onClose,
}: {
  kind: PickerKind;
  visible: boolean;
  value: string;
  // The current ink, for the pen previews.
  ink: InkId;
  onChoose: (id: string) => void;
  onClose: () => void;
}) {
  const [notice, setNotice] = useState(false);
  const { free, shop } = pickerChoices(kind);
  const close = () => {
    setNotice(false);
    onClose();
  };

  if (notice) {
    return (
      <BottomSheet visible={visible} title={COMING_SOON_TITLE} onClose={() => setNotice(false)}>
        <ThemedText type="default">{COMING_SOON_LINE}</ThemedText>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet visible={visible} title={TITLES[kind]} onClose={close}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Grid label={TITLES[kind]}>
          {free.map((id) => {
            const chosen = id === value;
            const label = stationeryLabel(kind, id);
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
                <StationeryPreview kind={kind} id={id} ink={ink} size={30} />
                <ThemedText type={chosen ? 'smallBold' : 'small'} style={styles.label}>
                  {chosen ? `✓ ${label}` : label}
                </ThemedText>
              </Pressable>
            );
          })}
        </Grid>

        <View style={styles.divider}>
          <View style={styles.dividerLine} />
          <ThemedText type="small" themeColor="textSecondary">
            In the Shop
          </ThemedText>
          <View style={styles.dividerLine} />
        </View>

        <Grid>
          {shop.map((id) => {
            const label = stationeryLabel(kind, id);
            return (
              <Pressable
                key={id}
                onPress={() => setNotice(true)}
                accessibilityRole="button"
                accessibilityLabel={`${label}, locked`}
                accessibilityHint="Coming soon in the Shop"
                style={({ pressed }) => [styles.swatch, pressed && styles.pressed]}>
                <View style={styles.lock}>
                  <LockIcon />
                </View>
                <StationeryPreview kind={kind} id={id} ink={ink} size={30} />
                <ThemedText type="small" themeColor="textSecondary" style={styles.label}>
                  {label}
                </ThemedText>
              </Pressable>
            );
          })}
        </Grid>
      </ScrollView>
    </BottomSheet>
  );
}

function Grid({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <View
      style={styles.grid}
      accessibilityRole={label ? 'radiogroup' : undefined}
      accessibilityLabel={label}>
      {children}
    </View>
  );
}

// A one-line explanation in a sheet (Pencil's Graphite).
export function NoticeSheet({
  visible,
  title,
  line,
  onClose,
}: {
  visible: boolean;
  title: string;
  line: string;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} title={title} onClose={onClose}>
      <ThemedText type="default">{line}</ThemedText>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  // Room for every paper on a small phone; the rest scrolls.
  scroll: {
    maxHeight: 420,
  },
  content: {
    gap: Spacing.three,
    paddingBottom: Spacing.one,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  // Three across, on every width (as in the Fold sheet).
  swatch: {
    flexGrow: 0,
    flexBasis: '31%',
    minHeight: 76,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
    borderRadius: Spacing.two,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: PaperColors.paperDark,
  },
  swatchChosen: {
    borderColor: PaperColors.ink,
    backgroundColor: PaperColors.goldLight,
  },
  lock: {
    position: 'absolute',
    top: Spacing.one + 2,
    right: Spacing.one + 2,
  },
  label: {
    textAlign: 'center',
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: inkAlpha(0.35),
  },
  pressed: {
    opacity: 0.7,
  },
});
