// Web: the same plane as paper-plane.tsx, as an inline <svg> (no CanvasKit).
import { View } from 'react-native';

import { PLANE_CREASE, PLANE_FILL, PLANE_VIEWBOX, type PaperPlaneProps } from './paper-plane-shape';

export type { PaperPlaneProps } from './paper-plane-shape';

export function PaperPlane({ width, fill, stroke, strokeWidth = 1.8, style }: PaperPlaneProps) {
  const height = (PLANE_VIEWBOX.height * width) / PLANE_VIEWBOX.width;
  return (
    <View style={[{ width, height }, style]} pointerEvents="none">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${PLANE_VIEWBOX.width} ${PLANE_VIEWBOX.height}`}
        style={{ overflow: 'visible', display: 'block' }}
        aria-hidden>
        <path
          d={PLANE_FILL}
          fill={fill}
          stroke={stroke}
          strokeWidth={stroke ? strokeWidth : undefined}
          strokeLinejoin="round"
        />
        {stroke ? (
          <path
            d={PLANE_CREASE}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        ) : null}
      </svg>
    </View>
  );
}
