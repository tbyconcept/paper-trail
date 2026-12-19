import type { StyleProp, ViewStyle } from 'react-native';

// The plane's shapes live in plane-folds.ts (one file for all six folds).
export type PaperPlaneProps = {
  // Drawn width in px; height follows the 56:34 viewBox.
  width: number;
  fill: string;
  // Outline and crease; omit for a flat, fill-only icon.
  stroke?: string;
  // In viewBox units (scaled with the plane).
  strokeWidth?: number;
  // The letter's fold (messages.fold). Omitted, null or unknown: a Dart.
  fold?: string | null;
  style?: StyleProp<ViewStyle>;
};
