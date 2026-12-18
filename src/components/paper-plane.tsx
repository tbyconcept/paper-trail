// Native: the folded paper plane drawn with Skia (react-native-svg isn't
// installed). Web gets paper-plane.web.tsx, an inline <svg>, so the Inbox
// doesn't have to wait for CanvasKit to load.
import { Canvas, Group, Path } from '@shopify/react-native-skia';
import { type StyleProp, type ViewStyle } from 'react-native';

import { PLANE_CREASE, PLANE_FILL, PLANE_VIEWBOX, type PaperPlaneProps } from './paper-plane-shape';

export type { PaperPlaneProps } from './paper-plane-shape';

export function PaperPlane({ width, fill, stroke, strokeWidth = 1.8, style }: PaperPlaneProps) {
  const scale = width / PLANE_VIEWBOX.width;
  const height = PLANE_VIEWBOX.height * scale;
  const canvasStyle: StyleProp<ViewStyle> = [{ width, height }, style];
  return (
    <Canvas style={canvasStyle} pointerEvents="none">
      <Group transform={[{ scale }]}>
        <Path path={PLANE_FILL} color={fill} style="fill" />
        {stroke ? (
          <>
            <Path
              path={PLANE_FILL}
              color={stroke}
              style="stroke"
              strokeWidth={strokeWidth}
              strokeJoin="round"
            />
            <Path
              path={PLANE_CREASE}
              color={stroke}
              style="stroke"
              strokeWidth={strokeWidth}
              strokeCap="round"
            />
          </>
        ) : null}
      </Group>
    </Canvas>
  );
}
