import type { JSX } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PaperColors } from '@/constants/theme';

import { ZONES, type FlightEventType } from './flight-zones';

// Key for the flight card's marks, drawn with plain views (not Skia) so it
// needs no CanvasKit on web. Symbols mirror flight-canvas-impl.tsx: keep
// colors/shapes in step if the canvas changes. Start/end markers aren't
// listed -- their own labels ("You" / a name) already say what they are.

const ZONE_SYMBOLS: Record<FlightEventType, () => JSX.Element> = {
  tree: () => (
    <View style={styles.treeBox}>
      <View style={styles.treeOutline} />
      <View style={styles.treeFill} />
    </View>
  ),
  bird: () => <View style={[styles.dot, { backgroundColor: PaperColors.ink }]} />,
  wind: () => <View style={[styles.dot, styles.outlined, { backgroundColor: PaperColors.sky }]} />,
  rain: () => <View style={[styles.bar, styles.rainBar]} />,
  thermal: () => <View style={styles.chevron} />,
};

const ITEMS: { key: string; label: string; symbol: () => JSX.Element }[] = [
  {
    key: 'route',
    label: 'Route',
    symbol: () => (
      <View style={styles.dotted}>
        <View style={styles.tinyDot} />
        <View style={styles.tinyDot} />
        <View style={styles.tinyDot} />
      </View>
    ),
  },
  { key: 'flown', label: 'Flown', symbol: () => <View style={[styles.bar, styles.flownBar]} /> },
  ...ZONES.map((zone) => ({ key: zone.type, label: zone.legendLabel, symbol: ZONE_SYMBOLS[zone.type] })),
];

const SUMMARY =
  'Legend: dotted line, route. Red line, distance flown. ' +
  ZONES.map((zone) => zone.legendLabel).join(', ') +
  ' mark events along the way.';

export function FlightLegend() {
  return (
    <View style={styles.legend} accessible accessibilityLabel={SUMMARY}>
      {ITEMS.map((item) => (
        <View key={item.key} style={styles.item}>
          <View style={styles.symbolBox}>{item.symbol()}</View>
          <ThemedText type="small" style={styles.label}>
            {item.label}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 12,
    rowGap: 2,
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  symbolBox: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 12,
    lineHeight: 16,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  outlined: {
    borderWidth: 1,
    borderColor: PaperColors.ink,
  },
  bar: {
    width: 16,
    borderRadius: 2,
  },
  flownBar: {
    // Matches the trail: postal red, not the gold accent (see flight-canvas-impl.tsx).
    height: 3,
    backgroundColor: PaperColors.postalRed,
  },
  rainBar: {
    height: 5,
    backgroundColor: PaperColors.rain,
  },
  dotted: {
    flexDirection: 'row',
    gap: 3,
  },
  tinyDot: {
    width: 2,
    height: 2,
    borderRadius: 1,
    backgroundColor: PaperColors.pencil,
  },
  // Tree: an ink triangle with a smaller pencil triangle inset ~1px inside
  // it (both via borders), matching the canvas tree's ink outline.
  treeBox: {
    width: 12,
    height: 13,
  },
  treeOutline: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 13,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: PaperColors.ink,
  },
  // Whole-pixel sizes: fractional border widths render lopsided on web.
  treeFill: {
    position: 'absolute',
    left: 2,
    top: 3,
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderBottomWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: PaperColors.pencil,
  },
  // Up-pointing chevron: a square's top+left borders, rotated 45 degrees.
  chevron: {
    width: 7,
    height: 7,
    marginTop: 4,
    borderTopWidth: 2.5,
    borderLeftWidth: 2.5,
    borderColor: PaperColors.updraft,
    transform: [{ rotate: '45deg' }],
  },
});
