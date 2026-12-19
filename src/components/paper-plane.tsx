// Native: the folded paper plane drawn with Skia (react-native-svg isn't
// installed). Web gets paper-plane.web.tsx, an inline <svg>, so the Inbox
// doesn't have to wait for CanvasKit to load. Shapes: plane-folds.ts.
import { Canvas, Group, Path } from '@shopify/react-native-skia';
import { type StyleProp, type ViewStyle } from 'react-native';

import { type PaperPlaneProps } from './paper-plane-shape';
import { foldArt, PLANE_VIEWBOX } from './plane-folds';

export type { PaperPlaneProps } from './paper-plane-shape';

export function PaperPlane({ width, fill, stroke, strokeWidth = 1.8, fold, style }: PaperPlaneProps) {
  const { icon } = foldArt(fold);
  const scale = width / PLANE_VIEWBOX.width;
  const height = PLANE_VIEWBOX.height * scale;
  const canvasStyle: StyleProp<ViewStyle> = [{ width, height }, style];
  return (
    <Canvas style={canvasStyle} pointerEvents="none">
      <Group transform={[{ scale }]}>
        <Path path={icon.fill} color={fill} style="fill" />
        {stroke ? (
          <>
            <Path
              path={icon.fill}
              color={stroke}
              style="stroke"
              strokeWidth={strokeWidth}
              strokeJoin="round"
            />
            {icon.creases.map((crease) => (
              <Path
                key={crease}
                path={crease}
                color={stroke}
                style="stroke"
                strokeWidth={strokeWidth}
                strokeCap="round"
              />
            ))}
          </>
        ) : null}
      </Group>
    </Canvas>
  );
}
