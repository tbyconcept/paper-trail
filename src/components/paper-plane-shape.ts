import type { StyleProp, ViewStyle } from 'react-native';

// Folded paper plane artwork, in a 56x34 viewBox.
export const PLANE_VIEWBOX = { width: 56, height: 34 } as const;
export const PLANE_FILL = 'M2 17 L54 2 L36 32 L26 21 Z';
export const PLANE_CREASE = 'M26 21 L54 2';

export type PaperPlaneProps = {
  // Drawn width in px; height follows the 56:34 viewBox.
  width: number;
  fill: string;
  // Outline and crease; omit for a flat, fill-only icon.
  stroke?: string;
  // In viewBox units (scaled with the plane).
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
};
