import { Canvas } from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
  type GestureStateChangeEvent,
  type GestureUpdateEvent,
  type PanGestureHandlerEventPayload,
} from 'react-native-gesture-handler';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { PaperColors, Spacing } from '@/constants/theme';
import { PAPER_COLORS, type DrawnPaper, type DrawnPen } from '@/lib/stationery-core';

import {
  type CapturedPoint,
  type CapturedStroke,
  type StrokeDocument,
} from './handwriting-stroke-path';
import { buildPenPath, PaperRules, PenStrokes } from './letter-skia';
import { useLayoutSize } from './use-layout-size';

// See flight-canvas-impl.tsx's header comment -- same rule applies here:
// this module must only be reached after Skia is ready (native: always;
// web: only via handwriting-canvas.web.tsx's dynamic import).

// Re-exported for existing consumers (handwriting-canvas.tsx/.web.tsx,
// src/lib/messages.ts) -- the types themselves now live in
// handwriting-stroke-path.ts, shared with the read-only renderer.
export type { CapturedPoint, CapturedStroke, StrokeDocument };

export type HandwritingCanvasProps = {
  penColor?: string;
  // The letter's pen and paper, shown live while writing (letterLook in
  // stationery-core). Defaults: Ballpoint on Plain, the look before D6.
  pen?: DrawnPen | null;
  paper?: DrawnPaper;
  onChangeStrokes: (strokes: StrokeDocument | null) => void;
};

type PanEvent =
  | GestureUpdateEvent<PanGestureHandlerEventPayload>
  | GestureStateChangeEvent<PanGestureHandlerEventPayload>;

// t is the clock time here; toDocument() turns it into milliseconds since
// the letter's first point.
function toPoint(event: PanEvent): CapturedPoint {
  const stylus = event.stylusData;
  return {
    x: event.x,
    y: event.y,
    pressure: stylus?.pressure,
    tiltX: stylus?.tiltX,
    tiltY: stylus?.tiltY,
    t: Date.now(),
  };
}

// The finished document: each point's t made relative to the first point.
function toDocument(strokes: CapturedStroke[], width: number, height: number): StrokeDocument {
  const t0 = strokes[0]?.points[0]?.t ?? 0;
  return {
    width,
    height,
    strokes: strokes.map((stroke) => ({
      points: stroke.points.map((p) =>
        p.t === undefined ? p : { ...p, t: Math.max(0, Math.round(p.t - t0)) },
      ),
    })),
  };
}

export default function HandwritingCanvasImpl({
  penColor = PaperColors.ink,
  pen = 'ballpoint',
  paper = 'plain',
  onChangeStrokes,
}: HandwritingCanvasProps) {
  // The drawing area's size, kept current from the wrapping view's layout
  // events. (Canvas's own onLayout isn't supported on Fabric, and Skia's
  // useCanvasSize() measures only once, at mount: when Handwrite opened
  // from Type mode with the keyboard still going down, that first size was
  // too small and stayed, so lined paper's rules, drawn across it, were
  // missing.) The rules, Pencil's grain and the saved letter size all use
  // it.
  const { size, onLayout } = useLayoutSize();

  // strokes/active live in one object so onEnd can commit the just-finished
  // stroke via a functional setState update -- no ref needed to read
  // "current" points, which avoids depending on a mutable value from
  // inside a gesture callback closed over at render time.
  const [canvasState, setCanvasState] = useState<{ strokes: CapturedStroke[]; active: CapturedPoint[] }>({
    strokes: [],
    active: [],
  });

  useEffect(() => {
    const { strokes } = canvasState;
    onChangeStrokes(strokes.length > 0 ? toDocument(strokes, size.width, size.height) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasState.strokes]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        // Runs handlers on the JS thread so they can call setState directly
        // -- this canvas captures discrete points rather than driving a
        // continuous animation, so there's no need for UI-thread worklets.
        .runOnJS(true)
        .minDistance(0)
        .onBegin((e) => {
          const point = toPoint(e);
          setCanvasState((prev) => ({ ...prev, active: [point] }));
        })
        .onUpdate((e) => {
          const point = toPoint(e);
          setCanvasState((prev) => ({ ...prev, active: [...prev.active, point] }));
        })
        .onEnd((_e, success) => {
          setCanvasState((prev) =>
            success && prev.active.length > 0
              ? { strokes: [...prev.strokes, { points: prev.active }], active: [] }
              : { ...prev, active: [] },
          );
        }),
    [],
  );

  const committedPaths = useMemo(
    () => canvasState.strokes.map((s) => buildPenPath(s.points, pen)),
    [canvasState.strokes, pen],
  );
  const activePath = useMemo(
    () => buildPenPath(canvasState.active, pen),
    [canvasState.active, pen],
  );
  const hasContent = canvasState.strokes.length > 0 || canvasState.active.length > 0;

  const handleClear = useCallback(() => {
    setCanvasState({ strokes: [], active: [] });
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <ThemedView style={[styles.container, { backgroundColor: PAPER_COLORS[paper] }]}>
        <View style={styles.toolbar}>
          <Pressable onPress={handleClear} disabled={!hasContent} hitSlop={12}>
            <ThemedText type="link" themeColor={hasContent ? 'accentOnCard' : 'textSecondary'}>
              Clear
            </ThemedText>
          </Pressable>
        </View>
        <GestureDetector gesture={pan}>
          <View style={styles.canvas} onLayout={onLayout}>
            <Canvas style={styles.canvas}>
              {paper === 'lined' ? (
                <PaperRules x0={0} x1={size.width} y0={0} y1={size.height} />
              ) : null}
              <PenStrokes
                paths={[...committedPaths, activePath]}
                pen={pen}
                inkColor={penColor}
                width={size.width}
                height={size.height}
              />
            </Canvas>
          </View>
        </GestureDetector>
      </ThemedView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  container: {
    flex: 1,
    borderRadius: Spacing.three,
    overflow: 'hidden',
  },
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  canvas: {
    flex: 1,
  },
});
