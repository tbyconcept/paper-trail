// THE fold art: every paper plane the app draws gets its shape from here,
// so the six folds can be redrawn by editing this one file.
//
// Each fold has:
//   icon   the plane as an icon, in a 56 x 34 viewBox (nose to the upper
//          right): cubbies, the "on the way" strip, plane cards, the Fold
//          picker, Welcome and the hello card. `fill` is the outline that
//          gets filled; `creases` are lines drawn on top (only when the
//          plane is drawn with a stroke).
//   glyph  a small plane pointing forward (+x, nose to the right), centred
//          on the origin, about 30 units long: the plane flying along the
//          route in the Tracking flight view, which rotates it to the
//          heading.
// All paths are SVG path data, read by both Skia (native) and <svg> (web).
//
// Placeholder art (2026-12): Dart is the original plane, unchanged. The
// other five are simple silhouettes, made to tell apart at small sizes:
// Glider long wings, Needle slim and pointed, Swallow a forked tail, Delta
// a wide triangle, Stunt short and wide.
//
// Pure data (no React, no Skia), so node --test can load it. The fold ids
// are the ones the database allows (src/lib/stationery-core.ts).
import type { FoldId } from '@/lib/stationery-core';

export const PLANE_VIEWBOX = { width: 56, height: 34 } as const;

export type FoldArt = {
  label: string;
  icon: { fill: string; creases: readonly string[] };
  glyph: string;
};

export const FOLD_ART: Record<FoldId, FoldArt> = {
  dart: {
    label: 'Dart',
    icon: { fill: 'M2 17 L54 2 L36 32 L26 21 Z', creases: ['M26 21 L54 2'] },
    glyph: 'M15 0 L-9 -8.25 L-4.5 0 L-9 8.25 Z',
  },
  glider: {
    label: 'Glider',
    icon: {
      fill: 'M50.3 8.1 L27.9 12.1 L19.6 2 L11.3 4.4 L17.9 14.9 L5.7 16.5 L10.2 19.6 L8 24.7 L19.2 19.5 L19.2 32 L27.5 29.6 L29.3 16.7 Z',
      creases: ['M50.3 8.1 L10.2 19.6'],
    },
    glyph:
      'M13 0 L0 -2.5 L-3 -15 L-8 -15 L-6 -2.5 L-13 -4.5 L-11 0 L-13 4.5 L-6 2.5 L-8 15 L-3 15 L0 2.5 Z',
  },
  needle: {
    label: 'Needle',
    icon: { fill: 'M54 8 L2 19.4 L8 21.2 L3.9 26 Z', creases: ['M54 8 L8 21.2'] },
    glyph: 'M17 0 L-13 -3.5 L-10 0 L-13 3.5 Z',
  },
  swallow: {
    label: 'Swallow',
    icon: {
      fill: 'M54 6.1 L17.1 7 L2 12.8 L16.2 16.9 L6.3 27.9 L22.2 24.9 Z',
      creases: ['M54 6.1 L16.2 16.9'],
    },
    glyph: 'M15 0 L-5 -9.5 L-14 -8 L-7 0 L-14 8 L-5 9.5 Z',
  },
  delta: {
    label: 'Delta',
    icon: { fill: 'M54 3.3 L2 2.7 L10.2 31.3 Z', creases: ['M54 3.3 L6.1 17'] },
    glyph: 'M12 0 L-12 -13 L-12 13 Z',
  },
  stunt: {
    label: 'Stunt',
    icon: {
      fill: 'M45.5 6.7 L22.8 2 L9 6 L18.6 17.3 L16.4 32 L30.3 28 L47 12.1 Z',
      creases: ['M46.2 9.4 L18.6 17.3'],
    },
    glyph: 'M9 -2.5 L-1 -12 L-8 -12 L-5 0 L-8 12 L-1 12 L9 2.5 Z',
  },
};

// The art for any stored fold: no fold, or an id this build doesn't know
// (a newer app's), draws as a Dart.
export function foldArt(fold: string | null | undefined): FoldArt {
  return (fold && Object.hasOwn(FOLD_ART, fold) && FOLD_ART[fold as FoldId]) || FOLD_ART.dart;
}
