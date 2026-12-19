// Small previews of a pen, an ink and a paper, for Compose's bar and the
// picker sheets. Plain views (no Skia), so they draw at once on every
// platform. Colors come from stationery-core, like the letters themselves.
import { StyleSheet, View } from 'react-native';

import { inkAlpha, PaperColors } from '@/constants/theme';
import {
  INK_COLORS,
  PAPER_COLORS,
  RULE_COLOR,
  type InkId,
  type PaperId,
} from '@/lib/stationery-core';

// A dot of ink.
export function InkDot({ ink, size = 20 }: { ink: InkId; size?: number }) {
  return (
    <View
      style={[
        styles.dot,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: INK_COLORS[ink] },
      ]}
    />
  );
}

// A little sheet of paper: its color, with rules on Lined and a grid on
// Graph.
export function PaperChip({ paper, size = 22 }: { paper: PaperId; size?: number }) {
  const width = Math.round(size * 0.8);
  const lined = paper === 'lined' || paper === 'graph';
  const steps = [0.3, 0.55, 0.8];
  return (
    <View style={[styles.chip, { width, height: size, backgroundColor: PAPER_COLORS[paper] }]}>
      {lined
        ? steps.map((f) => <View key={`h${f}`} style={[styles.ruleH, { top: size * f }]} />)
        : null}
      {paper === 'graph'
        ? steps.map((f) => <View key={`v${f}`} style={[styles.ruleV, { left: width * f }]} />)
        : null}
    </View>
  );
}

// A slanted pen: a body and a tip. Pencil is the yellow pencil with a
// graphite point; the Ballpoint's body is its ink; the Shop pens are grey
// until they are drawn properly.
export function PenGlyph({ pen, ink, size = 22 }: { pen: string; ink: InkId; size?: number }) {
  const body =
    pen === 'pencil'
      ? PaperColors.goldLight
      : pen === 'ballpoint'
        ? INK_COLORS[ink]
        : PaperColors.mutedText;
  const tip = pen === 'pencil' ? INK_COLORS.graphite : PaperColors.ink;
  const w = Math.max(4, Math.round(size * 0.24));
  return (
    <View style={[styles.penBox, { width: size, height: size }]}>
      <View style={[styles.pen, { transform: [{ rotate: '40deg' }] }]}>
        <View
          style={[
            styles.penBody,
            { width: w, height: size * 0.72, backgroundColor: body },
            pen === 'pencil' && styles.pencilBody,
          ]}
        />
        {/* The tip: a small triangle pointing down. */}
        <View
          style={[
            styles.penTip,
            {
              borderLeftWidth: w / 2,
              borderRightWidth: w / 2,
              borderTopWidth: size * 0.2,
              borderTopColor: tip,
            },
          ]}
        />
      </View>
    </View>
  );
}

// A small padlock for the Shop items.
export function LockIcon({
  size = 14,
  color = PaperColors.mutedText,
}: {
  size?: number;
  color?: string;
}) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center' }}>
      <View
        style={{
          width: size * 0.6,
          height: size * 0.55,
          borderWidth: Math.max(1.5, size * 0.12),
          borderBottomWidth: 0,
          borderColor: color,
          borderTopLeftRadius: size * 0.3,
          borderTopRightRadius: size * 0.3,
        }}
      />
      <View
        style={{
          width: size * 0.85,
          height: size * 0.5,
          borderRadius: size * 0.1,
          backgroundColor: color,
          marginTop: -1,
        }}
      />
    </View>
  );
}

// A small down chevron: "this opens a choice".
export function Chevron({ color = PaperColors.mutedText }: { color?: string }) {
  return (
    <View style={styles.chevronBox}>
      <View style={[styles.chevron, { borderColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: inkAlpha(0.3),
  },
  chip: {
    borderRadius: 2,
    borderWidth: 1,
    borderColor: inkAlpha(0.35),
    overflow: 'hidden',
  },
  ruleH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: RULE_COLOR,
  },
  ruleV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: RULE_COLOR,
  },
  penBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pen: {
    alignItems: 'center',
  },
  penBody: {
    borderTopLeftRadius: 1.5,
    borderTopRightRadius: 1.5,
  },
  pencilBody: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: inkAlpha(0.5),
  },
  penTip: {
    width: 0,
    height: 0,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  chevronBox: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevron: {
    width: 6,
    height: 6,
    borderRightWidth: 1.5,
    borderBottomWidth: 1.5,
    transform: [{ translateY: -2 }, { rotate: '45deg' }],
  },
});
