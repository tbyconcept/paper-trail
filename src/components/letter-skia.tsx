import {
  BlurMask,
  FractalNoise,
  Group,
  Line,
  Path,
  Rect,
  type SkPath,
} from '@shopify/react-native-skia';

import {
  HANDWRITING_RULE_SPACING,
  PENCIL_GRAIN,
  PENCIL_OPACITY,
  PENCIL_WIDTH_SCALE,
  RULE_COLOR,
  type DrawnPen,
} from '@/lib/stationery-core';

import { buildStrokePath, type CapturedPoint } from './handwriting-stroke-path';

// The one place handwriting is drawn in its pen and ink, and lined paper
// is ruled, for Skia canvases: the Compose canvas and the reader use these,
// so a letter looks the same while it's written and when it's opened.
// Skia-only: reach this module only from the *-impl.tsx files (after
// CanvasKit is ready on web; see flight-canvas-impl.tsx's header).

export function strokeWidthScale(pen: DrawnPen | null): number {
  return pen === 'pencil' ? PENCIL_WIDTH_SCALE : 1;
}

export function buildPenPath(points: CapturedPoint[], pen: DrawnPen | null): SkPath | null {
  return buildStrokePath(points, strokeWidthScale(pen));
}

// Strokes in the letter's pen. Ballpoint is exactly the look from before D6
// (filled outlines in the ink color). Pencil draws the same outlines a
// little soft, slightly see-through, with a light grain lifted out of the
// graphite (width x height: the area the grain covers, in the same units
// as the paths).
export function PenStrokes({
  paths,
  pen,
  inkColor,
  width,
  height,
}: {
  paths: (SkPath | null)[];
  pen: DrawnPen | null;
  inkColor: string;
  width: number;
  height: number;
}) {
  if (pen !== 'pencil') {
    return (
      <>
        {paths.map((path, i) =>
          path ? <Path key={i} path={path} color={inkColor} style="fill" /> : null,
        )}
      </>
    );
  }
  return (
    <Group layer opacity={PENCIL_OPACITY}>
      {paths.map((path, i) =>
        path ? (
          <Path key={i} path={path} color={inkColor} style="fill">
            <BlurMask blur={0.4} style="solid" />
          </Path>
        ) : null,
      )}
      {/* Grain: noise that takes away up to PENCIL_GRAIN of the graphite. */}
      <Rect x={0} y={0} width={width} height={height} blendMode="dstOut" opacity={PENCIL_GRAIN}>
        <FractalNoise freqX={0.45} freqY={0.45} octaves={2} />
      </Rect>
    </Group>
  );
}

// Lined paper's rules across a box (x0..x1, y0..y1), every spacing points,
// on the multiples of spacing so they stay put however much of the box is
// shown. strokeWidth in the same units (the reader passes 1/scale so the
// rules stay hairlines).
export function PaperRules({
  x0,
  x1,
  y0,
  y1,
  strokeWidth = 1,
  spacing = HANDWRITING_RULE_SPACING,
}: {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  strokeWidth?: number;
  spacing?: number;
}) {
  const lines: number[] = [];
  for (let k = Math.ceil(y0 / spacing); k * spacing <= y1; k++) {
    if (k > 0) lines.push(k * spacing);
  }
  return (
    <>
      {lines.map((y) => (
        <Line
          key={y}
          p1={{ x: x0, y }}
          p2={{ x: x1, y }}
          color={RULE_COLOR}
          strokeWidth={strokeWidth}
          style="stroke"
        />
      ))}
    </>
  );
}
