import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  Path,
  Skia,
  useCanvasSize,
  type SkContourMeasure,
  type SkPath,
} from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  type DerivedValue,
  type FrameInfo,
  runOnJS,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { PaperColors } from '@/constants/theme';

import {
  BIRD_RANGE,
  RAIN_RANGE,
  THERMAL_RANGE,
  TREE_RANGE,
  WIND_RANGE,
  ZONES,
  type FlightEvent,
  type FlightEventType,
} from './flight-zones';

// Re-exported for existing consumers (flight-canvas.tsx/.web.tsx,
// Tracking) -- the zone data/types themselves now live in flight-zones.ts,
// shared with Tracking's flight-log backfill for an already-landed message.
export type { FlightEvent, FlightEventType };

export type FlightCanvasProps = {
  departedAtMs: number;
  durationMs: number;
  landed: boolean;
  // Text shown at the route's start (sender) and end (recipient) markers --
  // "You" or a display name, from flightEndpointLabels() in
  // src/lib/flight-labels.ts. Plain strings on purpose: see PRIVACY below.
  startLabel: string;
  endLabel: string;
  onEvent?: (event: FlightEvent) => void;
};

// PRIVACY: the route is a fixed decorative arc scaled to the card, the same
// for every message. Its endpoints must never be derived from anyone's
// location, distance or heading -- recipient location is hidden by default
// (heading + ETA only), and the start/end markers are labels, not places.
// Heading/ETA belong in text outside the canvas; any future heading
// indicator must be its own element and must not move the end marker.

// Zone markers (tree, bird dot, wind dot, updraft chevron) get a constant,
// full-opacity ink outline (7.97:1 on the card's paperDark) so they stay
// visible at 3:1+ while their fill fades to show progress -- sky (1.77:1),
// pencil (2.11:1), and any fill dimmed to 30% fall short on their own.
const MARKER_OUTLINE_WIDTH = 1;

const PLANE_SIZE = 15;

// This module (and everything it imports) must not be evaluated until Skia
// is actually ready to use. On native that's always true. On web, the
// `Skia` export is bound to `global.CanvasKit` at *module-evaluation* time
// (see Skia.web.js), so this file must only ever be reached via a dynamic
// import() issued after LoadSkiaWeb() resolves -- see flight-canvas.web.tsx.
// Importing it statically on web would freeze `Skia` to an unusable object.
function buildPlanePath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(PLANE_SIZE, 0);
  p.lineTo(-PLANE_SIZE * 0.6, -PLANE_SIZE * 0.55);
  p.lineTo(-PLANE_SIZE * 0.3, 0);
  p.lineTo(-PLANE_SIZE * 0.6, PLANE_SIZE * 0.55);
  p.close();
  return p.build();
}

function buildSpeedLinesPath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(-18, -5);
  p.lineTo(-32, -5);
  p.moveTo(-18, 5);
  p.lineTo(-32, 5);
  return p.build();
}

function buildBirdPath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(-8, 2);
  p.quadTo(-4, -6, 0, 1);
  p.quadTo(4, -6, 8, 2);
  return p.build();
}

// Upward chevron for the thermal (warm updraft) marker: a shape as well as
// a color, so it never reads as the red flown-so-far trail.
function buildChevronPath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(-5, 3);
  p.lineTo(0, -3);
  p.lineTo(5, 3);
  return p.build();
}

function buildTreePath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(0, -20);
  p.lineTo(9, -4);
  p.lineTo(4, -4);
  p.lineTo(11, 8);
  p.lineTo(-11, 8);
  p.lineTo(-4, -4);
  p.lineTo(-9, -4);
  p.close();
  return p.build();
}

type Point = { x: number; y: number };

type Geometry = {
  path: SkPath;
  length: number;
  contour: SkContourMeasure;
  start: Point;
  end: Point;
  markers: Record<FlightEventType, Point>;
};

function buildGeometry(width: number, height: number): Geometry | null {
  if (width <= 0 || height <= 0) return null;

  const originX = width * 0.08;
  const originY = height * 0.86;
  const destX = width * 0.92;
  const destY = height * 0.32;
  const cp1X = width * 0.32;
  const cp1Y = height * 0.15;
  const cp2X = width * 0.64;
  const cp2Y = height * 0.05;

  const path = Skia.PathBuilder.Make()
    .moveTo(originX, originY)
    .cubicTo(cp1X, cp1Y, cp2X, cp2Y, destX, destY)
    .build();

  const iter = Skia.ContourMeasureIter(path, false, 1);
  const contour = iter.next();
  if (!contour) return null;
  const length = contour.length();

  const markers = Object.fromEntries(
    ZONES.map((zone) => {
      const mid = (zone.range[0] + zone.range[1]) / 2;
      const [pos] = contour.getPosTan(mid * length);
      return [zone.type, { x: pos.x, y: pos.y }];
    }),
  ) as Record<FlightEventType, { x: number; y: number }>;

  return {
    path,
    length,
    contour,
    start: { x: originX, y: originY },
    end: { x: destX, y: destY },
    markers,
  };
}

export default function FlightCanvasImpl({
  departedAtMs,
  durationMs,
  landed,
  startLabel,
  endLabel,
  onEvent,
}: FlightCanvasProps) {
  // Canvas's onLayout isn't supported on Fabric (see Canvas.tsx's own
  // deprecation warning) -- useCanvasSize() is Skia's replacement, backed
  // by an imperative .measure() call on the underlying native view rather
  // than a layout event.
  const { ref: canvasRef, size } = useCanvasSize();

  const geometry = useMemo(() => buildGeometry(size.width, size.height), [size.width, size.height]);

  const shapes = useMemo(
    () => ({
      plane: buildPlanePath(),
      speedLines: buildSpeedLinesPath(),
      bird: buildBirdPath(),
      tree: buildTreePath(),
      chevron: buildChevronPath(),
    }),
    [],
  );

  const progress = useSharedValue(0);
  const planeX = useSharedValue(0);
  const planeY = useSharedValue(0);
  const planeAngle = useSharedValue(0);
  const smear = useSharedValue(0);
  const thermalScale = useSharedValue(1);
  const birdAmount = useSharedValue(0);

  const treeFired = useSharedValue(false);
  const birdFired = useSharedValue(false);
  const windFired = useSharedValue(false);
  const rainFired = useSharedValue(false);
  const thermalFired = useSharedValue(false);

  const reportEvent = useCallback(
    (type: FlightEventType, label: string) => {
      onEvent?.({ type, label, at: Date.now() });
    },
    [onEvent],
  );

  const frameWorklet = useCallback((frameInfo: FrameInfo) => {
    'worklet';
    if (!geometry) return;

    const t = Math.max(0, Math.min(1, (Date.now() - departedAtMs) / durationMs));
    progress.value = t;

    const inTree = t >= TREE_RANGE[0] && t <= TREE_RANGE[1];
    const inBird = t >= BIRD_RANGE[0] && t <= BIRD_RANGE[1];
    const inWind = t >= WIND_RANGE[0] && t <= WIND_RANGE[1];
    const inRain = t >= RAIN_RANGE[0] && t <= RAIN_RANGE[1];
    const inThermal = t >= THERMAL_RANGE[0] && t <= THERMAL_RANGE[1];

    const [pos, tan] = geometry.contour.getPosTan(t * geometry.length);
    let x = pos.x;
    let y = pos.y;
    let angle = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;

    if (inTree) {
      const local = (t - TREE_RANGE[0]) / (TREE_RANGE[1] - TREE_RANGE[0]);
      y += Math.sin(local * Math.PI) * 6;
      if (!treeFired.value) {
        treeFired.value = true;
        runOnJS(reportEvent)('tree', ZONES[0].label);
      }
    }

    if (inBird) {
      const local = (t - BIRD_RANGE[0]) / (BIRD_RANGE[1] - BIRD_RANGE[0]);
      birdAmount.value = Math.sin(local * Math.PI);
      if (!birdFired.value) {
        birdFired.value = true;
        runOnJS(reportEvent)('bird', ZONES[1].label);
      }
    } else {
      birdAmount.value = 0;
    }

    if (inWind) {
      const wobble = Math.sin(frameInfo.timestamp / 140) * 10;
      const perp = ((angle + 90) * Math.PI) / 180;
      x += Math.cos(perp) * (14 + wobble);
      y += Math.sin(perp) * (14 + wobble);
      angle += Math.sin(frameInfo.timestamp / 110) * 8;
      if (!windFired.value) {
        windFired.value = true;
        runOnJS(reportEvent)('wind', ZONES[2].label);
      }
    }

    if (inRain) {
      smear.value = Math.min(1, smear.value + (frameInfo.timeSincePreviousFrame ?? 16) / 4000);
      if (!rainFired.value) {
        rainFired.value = true;
        runOnJS(reportEvent)('rain', ZONES[3].label);
      }
    }

    if (inThermal) {
      thermalScale.value = 1.3;
      if (!thermalFired.value) {
        thermalFired.value = true;
        runOnJS(reportEvent)('thermal', ZONES[4].label);
      }
    } else {
      thermalScale.value += (1 - thermalScale.value) * 0.08;
    }

    planeX.value = x;
    planeY.value = y;
    planeAngle.value = angle;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, departedAtMs, durationMs, reportEvent]);

  const frameCallback = useFrameCallback(frameWorklet, true);

  useEffect(() => {
    frameCallback.setActive(geometry !== null && !landed);
  }, [frameCallback, geometry, landed]);

  // Whenever landed, snap the visual state to its fully-flown end position.
  // Covers two cases uniformly: transitioning live (the frame loop above
  // has already animated to ~t=1 by the time `landed` flips, so this is a
  // no-op correction) and mounting already-landed -- e.g. reopened from
  // Inbox, where the loop above never runs even once since setActive()
  // above keeps it inactive from the start. Without this, the canvas would
  // render the plane frozen at its initial (0,0)/t=0 state instead of the
  // completed route.
  //
  // react-hooks/immutability (the reactCompiler experiment's linter) flags
  // any `.value =` write to a useSharedValue result it didn't itself
  // originate inside a hook it specifically recognizes (useFrameCallback's
  // own callback, for frameWorklet above, is allowlisted; a plain effect
  // or useAnimatedReaction reaching the same shared values is not) --
  // false positive for Reanimated's actual, intended mutation pattern, not
  // a real bug. Same category of friction this file already works around
  // for react-hooks/exhaustive-deps on frameWorklet's own closing line.
  useEffect(() => {
    if (!landed || !geometry) return;
    const [pos, tan] = geometry.contour.getPosTan(geometry.length);
    /* eslint-disable react-hooks/immutability */
    progress.value = 1;
    planeX.value = pos.x;
    planeY.value = pos.y;
    planeAngle.value = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
    thermalScale.value = 1;
    smear.value = 1;
    birdAmount.value = 0;
    /* eslint-enable react-hooks/immutability */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, geometry]);

  const planeTransform = useDerivedValue(() => [
    { translateX: planeX.value },
    { translateY: planeY.value },
    { rotate: (planeAngle.value * Math.PI) / 180 },
    { scale: thermalScale.value },
  ]);

  const speedLinesOpacity = useDerivedValue(() =>
    Math.max(0, Math.min(1, (thermalScale.value - 1) / 0.3)),
  );

  const rainOverlayEnd = useDerivedValue(() =>
    Math.max(RAIN_RANGE[0], Math.min(progress.value, RAIN_RANGE[1])),
  );

  const birdMarker = geometry?.markers.bird;
  const birdTransform = useDerivedValue(() => [
    { translateX: (birdMarker?.x ?? 0) - 30 + birdAmount.value * 60 },
    { translateY: (birdMarker?.y ?? 0) - 22 - birdAmount.value * 10 },
  ]);
  const birdOpacity = useDerivedValue(() => birdAmount.value);

  const treeMarkerOpacity = useDerivedValue<number>(() => (progress.value >= TREE_RANGE[0] ? 1 : 0.35));
  const birdMarkerOpacity = useDerivedValue(() => (progress.value >= BIRD_RANGE[1] ? 0.7 : 0.3));
  const windMarkerOpacity = useDerivedValue(() =>
    progress.value >= WIND_RANGE[0] ? (progress.value >= WIND_RANGE[1] ? 0.7 : 1) : 0.3,
  );
  const thermalMarkerOpacity = useDerivedValue<number>(() =>
    progress.value >= THERMAL_RANGE[1] ? 0.7 : progress.value >= THERMAL_RANGE[0] ? 1 : 0.3,
  );

  return (
    <View style={styles.root}>
      <Canvas ref={canvasRef} style={styles.canvas}>
        {geometry ? (
          <Group>
            {/* Dotted guide for the full route */}
            <Path path={geometry.path} style="stroke" strokeWidth={1.5} color={PaperColors.pencil} opacity={0.5}>
              <DashPathEffect intervals={[1, 6]} />
            </Path>

            {/* Solid trail flown so far */}
            <Path
              path={geometry.path}
              style="stroke"
              strokeWidth={2.5}
              color={PaperColors.postalRed}
              start={0}
              end={progress}
            />

            {/* Rain-smeared segment of the trail, accumulates and stays */}
            <Path
              path={geometry.path}
              style="stroke"
              strokeWidth={5}
              color={PaperColors.rain}
              opacity={smear}
              start={RAIN_RANGE[0]}
              end={rainOverlayEnd}
            />

            <TreeMarker point={geometry.markers.tree} treePath={shapes.tree} opacity={treeMarkerOpacity} />
            <Circle
              cx={geometry.markers.bird.x}
              cy={geometry.markers.bird.y}
              r={4}
              color={PaperColors.ink}
              opacity={birdMarkerOpacity}
            />
            <Circle
              cx={geometry.markers.bird.x}
              cy={geometry.markers.bird.y}
              r={4}
              style="stroke"
              strokeWidth={MARKER_OUTLINE_WIDTH}
              color={PaperColors.ink}
            />
            <Circle
              cx={geometry.markers.wind.x}
              cy={geometry.markers.wind.y}
              r={4}
              color={PaperColors.sky}
              opacity={windMarkerOpacity}
            />
            <Circle
              cx={geometry.markers.wind.x}
              cy={geometry.markers.wind.y}
              r={4}
              style="stroke"
              strokeWidth={MARKER_OUTLINE_WIDTH}
              color={PaperColors.ink}
            />
            <ChevronMarker
              point={geometry.markers.thermal}
              chevronPath={shapes.chevron}
              opacity={thermalMarkerOpacity}
            />

            {/* Route endpoints: sender (hollow ring) and recipient (postmark) */}
            <Circle
              cx={geometry.start.x}
              cy={geometry.start.y}
              r={5}
              style="stroke"
              strokeWidth={2}
              color={PaperColors.ink}
            />
            <Circle cx={geometry.end.x} cy={geometry.end.y} r={4.5} color={PaperColors.ink} />
            <Circle
              cx={geometry.end.x}
              cy={geometry.end.y}
              r={8}
              style="stroke"
              strokeWidth={1.5}
              color={PaperColors.ink}
            />

            <Group transform={birdTransform} opacity={birdOpacity}>
              <Path path={shapes.bird} style="stroke" strokeWidth={1.5} color={PaperColors.ink} />
            </Group>

            <Group transform={planeTransform}>
              <Path
                path={shapes.speedLines}
                style="stroke"
                strokeWidth={2}
                color={PaperColors.sky}
                opacity={speedLinesOpacity}
              />
              <Path path={shapes.plane} color={PaperColors.ink} style="fill" />
            </Group>
          </Group>
        ) : null}
      </Canvas>
      {geometry ? (
        <>
          <ThemedText
            type="smallBold"
            numberOfLines={1}
            accessibilityLabel={`From ${startLabel}`}
            style={[
              styles.endpointLabel,
              {
                left: Math.max(0, geometry.start.x - 6),
                top: geometry.start.y + LABEL_GAP,
                maxWidth: size.width * 0.45,
              },
            ]}>
            {startLabel}
          </ThemedText>
          <ThemedText
            type="smallBold"
            numberOfLines={1}
            accessibilityLabel={`To ${endLabel}`}
            style={[
              styles.endpointLabel,
              styles.endLabel,
              {
                right: Math.max(0, size.width - geometry.end.x - 8),
                top: geometry.end.y + LABEL_GAP + 4,
                maxWidth: size.width * 0.45,
              },
            ]}>
            {endLabel}
          </ThemedText>
        </>
      ) : null}
    </View>
  );
}

const LABEL_GAP = 8;

function TreeMarker({
  point,
  treePath,
  opacity,
}: {
  point: Point;
  treePath: SkPath;
  opacity: DerivedValue<number>;
}) {
  const transform = useMemo(() => [{ translateX: point.x }, { translateY: point.y }], [point.x, point.y]);
  // Fill fades with progress; the ink outline stays at full opacity (3:1+).
  return (
    <Group transform={transform}>
      <Path path={treePath} color={PaperColors.pencil} style="fill" opacity={opacity} />
      <Path
        path={treePath}
        color={PaperColors.ink}
        style="stroke"
        strokeWidth={MARKER_OUTLINE_WIDTH}
        strokeJoin="round"
      />
    </Group>
  );
}

function ChevronMarker({
  point,
  chevronPath,
  opacity,
}: {
  point: Point;
  chevronPath: SkPath;
  opacity: DerivedValue<number>;
}) {
  const transform = useMemo(() => [{ translateX: point.x }, { translateY: point.y }], [point.x, point.y]);
  // Outline: a wider ink stroke at full opacity, then the middle knocked
  // back out in the card color (paperDark), then the ochre stroke on top,
  // which fades with progress. Leaves a 1px ink edge either side, and the
  // faded ochre reads against the card rather than against the ink.
  return (
    <Group transform={transform}>
      <Path
        path={chevronPath}
        color={PaperColors.ink}
        style="stroke"
        strokeWidth={CHEVRON_WIDTH + MARKER_OUTLINE_WIDTH * 2}
        strokeCap="round"
        strokeJoin="round"
      />
      <Path
        path={chevronPath}
        color={PaperColors.paperDark}
        style="stroke"
        strokeWidth={CHEVRON_WIDTH}
        strokeCap="round"
        strokeJoin="round"
      />
      <Path
        path={chevronPath}
        color={PaperColors.updraft}
        style="stroke"
        strokeWidth={CHEVRON_WIDTH}
        strokeCap="round"
        strokeJoin="round"
        opacity={opacity}
      />
    </Group>
  );
}

const CHEVRON_WIDTH = 2.5;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  canvas: {
    flex: 1,
  },
  endpointLabel: {
    position: 'absolute',
  },
  endLabel: {
    textAlign: 'right',
  },
});
