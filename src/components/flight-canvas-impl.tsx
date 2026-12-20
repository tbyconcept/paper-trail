import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  Path,
  Skia,
  type SkContourMeasure,
  type SkPath,
} from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { type FrameInfo, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { PaperColors } from '@/constants/theme';
import { lastShownProgress, nextShownProgress, type FlightTiming } from '@/lib/flight-progress';
import type { StoryMarker, StoryMarkerType } from '@/lib/flight-story';

import { foldArt } from './plane-folds';

export type FlightCanvasProps = {
  // The server's timing (src/lib/flight-progress.ts). The plane's shown
  // progress never goes down while this canvas is mounted, even when a
  // refreshed timing would put it a hair behind (a weather delay read a
  // little late): the plane pauses until the new timing catches up.
  timing: FlightTiming;
  // The letter's id: the canvas starts from the highest progress already
  // shown for it in this app session (lastShownProgress), so reopening
  // Tracking never draws the plane further back.
  flightId?: string;
  landed: boolean;
  // What to show at the route's start (sender) and end (recipient), from
  // flightEndpoints() in src/lib/flight-labels.ts. null = that person's
  // location is hidden from the viewer: no marker and no label at that end,
  // and the dotted route fades out there. Plain strings only: see PRIVACY.
  start: FlightEndpoint | null;
  end: FlightEndpoint | null;
  // The letter's fold (messages.fold): the shape of the plane on the route.
  fold?: string | null;
  // Moments the plane has already passed (from get_flight_log): story
  // moments and real weather. Only these are marked: nothing ahead of the
  // plane is ever drawn.
  markers: readonly StoryMarker[];
};

export type FlightEndpoint = {
  // "You" or a display name.
  label: string;
  // A place name, only when that person's visibility allows it (decided
  // server-side by get_flight_view). Never coordinates.
  place?: string | null;
};

// PRIVACY: the route is a fixed decorative arc scaled to the card, the same
// for every message. Its endpoints must never be derived from anyone's
// location, distance or heading: the markers are labels, not places, and
// a place *name* appears only when that person's location_visibility
// allows it. Heading/distance/ETA belong in text outside the canvas; any
// future heading indicator must be its own element and must not move the
// end marker.

// Dotted route: where it runs solid, and the fading tail drawn at an end
// whose marker is hidden (so the route doesn't point at a spot).
const ROUTE_GUIDE_OPACITY = 0.5;
const HIDDEN_END_FADE: { from: number; to: number; opacity: number }[] = [
  { from: 0.88, to: 0.92, opacity: 0.3 },
  { from: 0.92, to: 0.96, opacity: 0.15 },
];
const HIDDEN_START_FADE: { from: number; to: number; opacity: number }[] = [
  { from: 0.04, to: 0.08, opacity: 0.15 },
  { from: 0.08, to: 0.12, opacity: 0.3 },
];

// Story markers (tree, bird dot, wind dot, rain dot, updraft chevron) get a
// constant, full-opacity ink outline (7.97:1 on the card's paperDark) so they
// stay visible at 3:1+ -- sky (1.77:1), pencil (2.11:1) and a 70% fill fall
// short on their own.
const MARKER_OUTLINE_WIDTH = 1;
// Every marker is behind the plane (reached), so they share one fill opacity.
const MARKER_FILL_OPACITY = 0.7;
// A moment's little animation (tree bump, birds, wobble, updraft) plays while
// the plane is within this much progress after it -- at least 4 seconds.
const EFFECT_SPAN = 0.03;
const EFFECT_MIN_MS = 4000;

// This module (and everything it imports) must not be evaluated until Skia
// is actually ready to use. On native that's always true. On web, the
// `Skia` export is bound to `global.CanvasKit` at *module-evaluation* time
// (see Skia.web.js), so this file must only ever be reached via a dynamic
// import() issued after LoadSkiaWeb() resolves -- see flight-canvas.web.tsx.
// Importing it statically on web would freeze `Skia` to an unusable object.
// The plane flying the route: the letter's fold, as the small
// forward-pointing glyph from plane-folds.ts (nose along +x, rotated to the
// heading). Falls back to a Dart for a missing or unknown fold.
function buildPlanePath(fold: string | null | undefined): SkPath {
  return Skia.Path.MakeFromSVGString(foldArt(fold).glyph) ?? Skia.Path.MakeFromSVGString(foldArt('dart').glyph)!;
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

function buildDiamondPath(): SkPath {
  const p = Skia.PathBuilder.Make();
  p.moveTo(0, -6);
  p.lineTo(5, 0);
  p.lineTo(0, 6);
  p.lineTo(-5, 0);
  p.close();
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

// Space between the start marker's centre and the canvas's bottom edge:
// the ring (r=5 + 2px stroke) plus a little air.
const START_MARKER_INSET = 12;
// Start marker's x, as a fraction of the canvas width.
const START_X_FRACTION = 0.08;

type Geometry = {
  path: SkPath;
  length: number;
  contour: SkContourMeasure;
  start: Point;
  end: Point;
};

type MarkerPoint = { id: string; type: StoryMarkerType; at: number; x: number; y: number };

function buildGeometry(width: number, height: number): Geometry | null {
  if (width <= 0 || height <= 0) return null;

  const originX = width * START_X_FRACTION;
  // Near the canvas's bottom edge: the start label sits *below* the canvas,
  // in normal layout flow (see FlightCanvasImpl), not over it.
  const originY = height - START_MARKER_INSET;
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

  return {
    path,
    length,
    contour,
    start: { x: originX, y: originY },
    end: { x: destX, y: destY },
  };
}

export default function FlightCanvasImpl({ timing, flightId, landed, start, end, fold, markers }: FlightCanvasProps) {
  // Size comes from the wrapping View's onLayout, not Skia's
  // useCanvasSize(): that measures once on mount, so it went stale when the
  // in-flow start label below the canvas appeared after the flight view
  // loaded (or on rotation) -- leaving the start marker clipped off. The
  // Canvas fills this View exactly. (Only Canvas's *own* onLayout is
  // unsupported on Fabric; a plain View's is fine.)
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onCanvasAreaLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  const geometry = useMemo(() => buildGeometry(size.width, size.height), [size.width, size.height]);
  const markerPoints = useMemo<MarkerPoint[]>(() => {
    if (!geometry) return [];
    return markers.map((marker) => {
      const [pos] = geometry.contour.getPosTan(marker.at * geometry.length);
      return { id: marker.id, type: marker.type, at: marker.at, x: pos.x, y: pos.y };
    });
  }, [geometry, markers]);
  const effectSpan = Math.max(EFFECT_SPAN, EFFECT_MIN_MS / Math.max(1, timing.durationMs));

  const planePath = useMemo(() => buildPlanePath(fold), [fold]);
  const shapes = useMemo(
    () => ({
      speedLines: buildSpeedLinesPath(),
      bird: buildBirdPath(),
      tree: buildTreePath(),
      chevron: buildChevronPath(),
      diamond: buildDiamondPath(),
    }),
    [],
  );

  // Starts from the highest progress already shown for this letter
  // (Tracking records it as the clock runs: shownProgress).
  const [initialProgress] = useState(() => (flightId ? lastShownProgress(flightId) : 0));
  const progress = useSharedValue(initialProgress);
  const planeX = useSharedValue(0);
  const planeY = useSharedValue(0);
  const planeAngle = useSharedValue(0);
  const thermalScale = useSharedValue(1);
  const birdAmount = useSharedValue(0);
  const birdX = useSharedValue(0);
  const birdY = useSharedValue(0);

  const frameWorklet = useCallback((frameInfo: FrameInfo) => {
    'worklet';
    if (!geometry) return;

    // Never less than the last frame showed (see FlightCanvasProps.timing).
    const t = nextShownProgress(progress.value, timing, Date.now());
    progress.value = t;

    const [pos, tan] = geometry.contour.getPosTan(t * geometry.length);
    let x = pos.x;
    let y = pos.y;
    let angle = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
    let bird = 0;
    let lift = false;

    // A short flourish just after each moment the plane has passed.
    for (const marker of markerPoints) {
      if (t < marker.at || t > marker.at + effectSpan) continue;
      const local = (t - marker.at) / effectSpan;
      if (marker.type === 'tree') {
        y += Math.sin(local * Math.PI) * 6;
      } else if (marker.type === 'bird') {
        bird = Math.sin(local * Math.PI);
        birdX.value = marker.x;
        birdY.value = marker.y;
      } else if (marker.type === 'wind') {
        const wobble = Math.sin(frameInfo.timestamp / 140) * 10 * Math.sin(local * Math.PI);
        const perp = ((angle + 90) * Math.PI) / 180;
        x += Math.cos(perp) * wobble;
        y += Math.sin(perp) * wobble;
        angle += Math.sin(frameInfo.timestamp / 110) * 8 * Math.sin(local * Math.PI);
      } else if (marker.type === 'thermal') {
        lift = true;
      }
    }

    birdAmount.value = bird;
    thermalScale.value = lift ? 1.3 : thermalScale.value + (1 - thermalScale.value) * 0.08;
    planeX.value = x;
    planeY.value = y;
    planeAngle.value = angle;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, timing, markerPoints, effectSpan]);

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

  const birdTransform = useDerivedValue(() => [
    { translateX: birdX.value - 30 + birdAmount.value * 60 },
    { translateY: birdY.value - 22 - birdAmount.value * 10 },
  ]);
  const birdOpacity = useDerivedValue(() => birdAmount.value);

  return (
    <View style={styles.root}>
      {/* The canvas area clips, so the absolutely positioned end label can
          never spill out of it, however long the name or place. */}
      <View style={styles.canvasArea} onLayout={onCanvasAreaLayout}>
        <Canvas style={styles.canvas}>
          {geometry ? (
            <Group>
              {/* Dotted guide for the route, fading out at any hidden end */}
              {[
                ...(start ? [] : HIDDEN_START_FADE),
                { from: start ? 0 : 0.12, to: end ? 1 : 0.88, opacity: ROUTE_GUIDE_OPACITY },
                ...(end ? [] : HIDDEN_END_FADE),
              ].map((segment) => (
                <Path
                  key={`${segment.from}-${segment.to}`}
                  path={geometry.path}
                  style="stroke"
                  strokeWidth={1.5}
                  color={PaperColors.pencil}
                  opacity={segment.opacity}
                  start={segment.from}
                  end={segment.to}>
                  <DashPathEffect intervals={[1, 6]} />
                </Path>
              ))}

              {/* Solid trail flown so far. Stays postal red (not the gold
                  accent): the updraft chevron is the same gold, and the
                  trail must not read as an updraft. */}
              <Path
                path={geometry.path}
                style="stroke"
                strokeWidth={2.5}
                color={PaperColors.postalRed}
                start={0}
                end={progress}
              />

              {markerPoints.map((marker) => (
                <StoryMarkerMark key={marker.id} marker={marker} shapes={shapes} />
              ))}

              {/* Route endpoints: sender (hollow ring) and recipient (postmark),
                  each only if that person's location isn't hidden from the viewer */}
              {start ? (
                <Circle
                  cx={geometry.start.x}
                  cy={geometry.start.y}
                  r={5}
                  style="stroke"
                  strokeWidth={2}
                  color={PaperColors.ink}
                />
              ) : null}
              {end ? (
                <Group>
                  <Circle cx={geometry.end.x} cy={geometry.end.y} r={4.5} color={PaperColors.ink} />
                  <Circle
                    cx={geometry.end.x}
                    cy={geometry.end.y}
                    r={8}
                    style="stroke"
                    strokeWidth={1.5}
                    color={PaperColors.ink}
                  />
                </Group>
              ) : null}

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
                <Path path={planePath} color={PaperColors.ink} style="fill" />
              </Group>
            </Group>
          ) : null}
        </Canvas>
        {geometry && end ? (
          <EndpointLabel
            endpoint={end}
            prefix="To"
            align="right"
            style={{
              right: Math.max(0, size.width - geometry.end.x - 8),
              top: geometry.end.y + LABEL_GAP + 4,
              maxWidth: size.width * 0.45,
            }}
          />
        ) : null}
      </View>
      {/* Start label: in normal flow under the canvas (not absolute), so it
          takes real height and pushes whatever follows -- the legend --
          down instead of overlapping it, for any length of name or place.
          Indented to sit under the start marker. */}
      {start ? (
        <EndpointLabel
          endpoint={start}
          prefix="From"
          align="left"
          style={{
            marginLeft: Math.max(0, size.width * START_X_FRACTION - 6),
            marginTop: START_LABEL_GAP,
            marginBottom: START_LABEL_GAP * 3,
            maxWidth: size.width > 0 ? size.width * 0.7 : undefined,
          }}
          inFlow
        />
      ) : null}
    </View>
  );
}

const START_LABEL_GAP = 2;

const LABEL_GAP = 8;

function EndpointLabel({
  endpoint,
  prefix,
  align,
  style,
  inFlow = false,
}: {
  endpoint: FlightEndpoint;
  prefix: 'From' | 'To';
  align: 'left' | 'right';
  style: {
    left?: number;
    right?: number;
    top?: number;
    marginLeft?: number;
    marginTop?: number;
    marginBottom?: number;
    maxWidth?: number;
  };
  inFlow?: boolean;
}) {
  const textAlign = align === 'right' ? styles.endLabel : null;
  return (
    <View
      accessible
      accessibilityLabel={`${prefix} ${endpoint.label}${endpoint.place ? `, ${endpoint.place}` : ''}`}
      style={[
        inFlow ? styles.inFlowLabel : styles.endpointLabel,
        align === 'right' && styles.endLabelBox,
        style,
      ]}>
      <ThemedText type="smallBold" numberOfLines={1} style={textAlign}>
        {endpoint.label}
      </ThemedText>
      {endpoint.place ? (
        <ThemedText type="small" numberOfLines={2} style={[styles.placeLine, textAlign]}>
          {endpoint.place}
        </ThemedText>
      ) : null}
    </View>
  );
}

function StoryMarkerMark({
  marker,
  shapes,
}: {
  marker: MarkerPoint;
  shapes: { tree: SkPath; chevron: SkPath; diamond: SkPath };
}) {
  if (marker.type === 'tree') {
    return <TreeMarker point={marker} treePath={shapes.tree} opacity={MARKER_FILL_OPACITY} />;
  }
  if (marker.type === 'thermal') {
    return <ChevronMarker point={marker} chevronPath={shapes.chevron} opacity={MARKER_FILL_OPACITY} />;
  }
  if (marker.type === 'headwind' || marker.type === 'storm') {
    // Real weather: a diamond (headwind sky, storm ink), ink outline.
    return (
      <DiamondMarker
        point={marker}
        diamondPath={shapes.diamond}
        fill={marker.type === 'headwind' ? PaperColors.sky : PaperColors.ink}
      />
    );
  }
  const fill =
    marker.type === 'bird' ? PaperColors.ink : marker.type === 'wind' ? PaperColors.sky : PaperColors.rain;
  return (
    <Group>
      <Circle cx={marker.x} cy={marker.y} r={4} color={fill} opacity={MARKER_FILL_OPACITY} />
      <Circle
        cx={marker.x}
        cy={marker.y}
        r={4}
        style="stroke"
        strokeWidth={MARKER_OUTLINE_WIDTH}
        color={PaperColors.ink}
      />
    </Group>
  );
}

function DiamondMarker({ point, diamondPath, fill }: { point: Point; diamondPath: SkPath; fill: string }) {
  const transform = useMemo(() => [{ translateX: point.x }, { translateY: point.y }], [point.x, point.y]);
  return (
    <Group transform={transform}>
      <Path path={diamondPath} color={fill} style="fill" opacity={MARKER_FILL_OPACITY} />
      <Path
        path={diamondPath}
        color={PaperColors.ink}
        style="stroke"
        strokeWidth={MARKER_OUTLINE_WIDTH}
        strokeJoin="round"
      />
    </Group>
  );
}

function TreeMarker({ point, treePath, opacity }: { point: Point; treePath: SkPath; opacity: number }) {
  const transform = useMemo(() => [{ translateX: point.x }, { translateY: point.y }], [point.x, point.y]);
  // The fill is softened; the ink outline stays at full opacity (3:1+).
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

function ChevronMarker({ point, chevronPath, opacity }: { point: Point; chevronPath: SkPath; opacity: number }) {
  const transform = useMemo(() => [{ translateX: point.x }, { translateY: point.y }], [point.x, point.y]);
  // Outline: a wider ink stroke at full opacity, then the middle knocked
  // back out in the card color (paperDark), then the softened ochre stroke
  // on top. Leaves a 1px ink edge either side, and the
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
  canvasArea: {
    flex: 1,
    overflow: 'hidden',
  },
  canvas: {
    flex: 1,
  },
  endpointLabel: {
    position: 'absolute',
  },
  inFlowLabel: {
    alignSelf: 'flex-start',
  },
  endLabel: {
    textAlign: 'right',
  },
  endLabelBox: {
    alignItems: 'flex-end',
  },
  placeLine: {
    fontSize: 12,
    lineHeight: 16,
  },
});
