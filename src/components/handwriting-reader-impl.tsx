import { Canvas, Group } from '@shopify/react-native-skia';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { PaperColors } from '@/constants/theme';
import type { DrawnPaper, DrawnPen } from '@/lib/stationery-core';

import { type StrokeDocument } from './handwriting-stroke-path';
import { buildPenPath, PaperRules, PenStrokes } from './letter-skia';
import { useLayoutSize } from './use-layout-size';

// See flight-canvas-impl.tsx's header comment -- same rule applies here:
// this module must only be reached after Skia is ready (native: always;
// web: only via handwriting-reader.web.tsx's dynamic import).

export type HandwritingReaderProps = {
  document: StrokeDocument;
  penColor?: string;
  // The letter's pen and paper (letterLook in stationery-core). Defaults
  // are the look from before D6: Ballpoint on Plain.
  pen?: DrawnPen | null;
  paper?: DrawnPaper;
};

export default function HandwritingReaderImpl({
  document,
  penColor = PaperColors.ink,
  pen = 'ballpoint',
  paper = 'plain',
}: HandwritingReaderProps) {
  // Static (read-only) counterpart to HandwritingCanvasImpl -- same
  // stroke geometry and pen look (letter-skia.tsx), no gesture handling,
  // since the document is already finished.
  // Kept current from layout events (see handwriting-canvas-impl.tsx).
  const { size, onLayout } = useLayoutSize();

  const paths = useMemo(
    () => document.strokes.map((s) => buildPenPath(s.points, pen)),
    [document, pen],
  );

  // The document was captured at the compose-time canvas's own size, which
  // is rarely the same box this is read back in (different screen,
  // different card layout) -- scale-to-fit and center, same as an image
  // with `resizeMode: contain`.
  const fit = useMemo(() => {
    if (size.width <= 0 || size.height <= 0 || document.width <= 0 || document.height <= 0) {
      return null;
    }
    const scale = Math.min(size.width / document.width, size.height / document.height);
    const offsetX = (size.width - document.width * scale) / 2;
    const offsetY = (size.height - document.height * scale) / 2;
    return { scale, offsetX, offsetY };
  }, [size.width, size.height, document.width, document.height]);

  const transform = fit
    ? [{ translateX: fit.offsetX }, { translateY: fit.offsetY }, { scale: fit.scale }]
    : [];

  return (
    <View style={styles.canvas} onLayout={onLayout}>
      <Canvas style={styles.canvas}>
        <Group transform={transform}>
          {/* Rules in the letter's own coordinates, so they sit where the
            writer saw them, carried on across the whole box. */}
          {paper === 'lined' && fit ? (
            <PaperRules
              x0={-fit.offsetX / fit.scale}
              x1={(size.width - fit.offsetX) / fit.scale}
              y0={-fit.offsetY / fit.scale}
              y1={(size.height - fit.offsetY) / fit.scale}
              strokeWidth={1 / fit.scale}
            />
          ) : null}
          <PenStrokes
            paths={paths}
            pen={pen}
            inkColor={penColor}
            width={document.width}
            height={document.height}
          />
        </Group>
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
  },
});
