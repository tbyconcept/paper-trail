// Web: the same plane as paper-plane.tsx, as an inline <svg> (no CanvasKit).
// Shapes: plane-folds.ts.
import { View } from 'react-native';

import { type PaperPlaneProps } from './paper-plane-shape';
import { foldArt, PLANE_VIEWBOX } from './plane-folds';

export type { PaperPlaneProps } from './paper-plane-shape';

export function PaperPlane({ width, fill, stroke, strokeWidth = 1.8, fold, style }: PaperPlaneProps) {
  const { icon } = foldArt(fold);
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
          d={icon.fill}
          fill={fill}
          stroke={stroke}
          strokeWidth={stroke ? strokeWidth : undefined}
          strokeLinejoin="round"
        />
        {stroke
          ? icon.creases.map((crease) => (
              <path
                key={crease}
                d={crease}
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
              />
            ))
          : null}
      </svg>
    </View>
  );
}
