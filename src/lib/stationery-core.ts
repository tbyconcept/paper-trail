// Letter stationery (D6): the pen, ink, paper and fold a sender picks for
// each letter. Pure data and rules (no React, no Supabase), so it can be
// unit tested with node --test (stationery-core.test.mjs).
//
// The ids MUST match supabase/migrations/20261221120000_letter_stationery.sql
// (the CHECK constraints on public.messages and cosmetic_tier()).
// stationery-core.test.mjs reads that file and fails if they drift.
//
// Cosmetic only: nothing here ever changes how fast a plane flies.

export type StationeryKind = 'pen' | 'ink' | 'paper' | 'fold';
export type Tier = 'free' | 'paid';

export const PEN_IDS = ['ballpoint', 'pencil', 'fountain', 'brush', 'marker', 'dip'] as const;
export const INK_IDS = [
  'black',
  'indigo',
  'postal_red',
  'graphite',
  'marbled',
  'pinstripe',
  'chevron',
  'wave',
] as const;
export const PAPER_IDS = [
  'plain',
  'lined',
  'kraft',
  'graph',
  'vellum',
  'pastel_rose',
  'pastel_butter',
  'pastel_mint',
  'pastel_sky',
] as const;
export const FOLD_IDS = ['dart', 'glider', 'needle', 'swallow', 'delta', 'stunt'] as const;

export type PenId = (typeof PEN_IDS)[number];
export type InkId = (typeof INK_IDS)[number];
export type PaperId = (typeof PAPER_IDS)[number];
export type FoldId = (typeof FOLD_IDS)[number];

export const STATIONERY_IDS: Record<StationeryKind, readonly string[]> = {
  pen: PEN_IDS,
  ink: INK_IDS,
  paper: PAPER_IDS,
  fold: FOLD_IDS,
};

// Free for everyone. Everything else is paid (the Shop, build step 11).
// 'graphite' is free because it only ever comes with the free Pencil.
const FREE_IDS: Record<StationeryKind, readonly string[]> = {
  pen: ['ballpoint', 'pencil'],
  ink: ['black', 'indigo', 'postal_red', 'graphite'],
  paper: ['plain', 'lined'],
  fold: FOLD_IDS,
};

// Same answer as the server's cosmetic_tier(): null for an unknown id.
export function stationeryTier(kind: StationeryKind, id: string): Tier | null {
  if (!STATIONERY_IDS[kind].includes(id)) return null;
  return FREE_IDS[kind].includes(id) ? 'free' : 'paid';
}

// What a sender's letter is written with. pen is null for typed letters.
export type Stationery = {
  pen: PenId | null;
  ink: InkId;
  paper: PaperId;
  fold: FoldId;
};

export const DEFAULT_PEN: PenId = 'ballpoint';
export const DEFAULT_INK: InkId = 'black';
export const DEFAULT_PAPER: PaperId = 'plain';
export const DEFAULT_FOLD: FoldId = 'dart';

export type LetterType = 'typed' | 'handwritten';

// The stationery send_message will store for these choices, applying the
// same rules: typed letters have no pen, handwriting defaults to
// Ballpoint, Pencil always writes in graphite, and graphite is only ever
// Pencil's ink.
export function resolveStationery(
  contentType: LetterType,
  choice: Partial<{ pen: PenId | null; ink: InkId; paper: PaperId; fold: FoldId }> = {},
): Stationery {
  const pen = contentType === 'handwritten' ? (choice.pen ?? DEFAULT_PEN) : null;
  let ink: InkId = choice.ink ?? DEFAULT_INK;
  if (pen === 'pencil') ink = 'graphite';
  else if (ink === 'graphite') ink = DEFAULT_INK;
  return {
    pen,
    ink,
    paper: choice.paper ?? DEFAULT_PAPER,
    fold: choice.fold ?? DEFAULT_FOLD,
  };
}

// send_message's stationery parameters.
export function stationeryParams(stationery: Stationery): {
  p_pen_style: PenId | null;
  p_ink_color: InkId;
  p_paper_style: PaperId;
  p_fold: FoldId;
} {
  return {
    p_pen_style: stationery.pen,
    p_ink_color: stationery.ink,
    p_paper_style: stationery.paper,
    p_fold: stationery.fold,
  };
}

// NAMES AND THE FREE / PAID SPLIT ------------------------------------------------

export const STATIONERY_LABELS: {
  pen: Record<PenId, string>;
  ink: Record<InkId, string>;
  paper: Record<PaperId, string>;
} = {
  pen: {
    ballpoint: 'Ballpoint',
    pencil: 'Pencil',
    fountain: 'Fountain',
    brush: 'Brush',
    marker: 'Marker',
    dip: 'Dip pen',
  },
  ink: {
    black: 'Ink black',
    indigo: 'Indigo',
    postal_red: 'Postal red',
    graphite: 'Graphite',
    marbled: 'Marbled',
    pinstripe: 'Pinstripe',
    chevron: 'Chevron',
    wave: 'Wave',
  },
  paper: {
    plain: 'Plain',
    lined: 'Lined',
    kraft: 'Kraft',
    graph: 'Graph',
    vellum: 'Vellum',
    pastel_rose: 'Rose',
    pastel_butter: 'Butter',
    pastel_mint: 'Mint',
    pastel_sky: 'Sky',
  },
};

// Paid items are locked for everyone, dev testers included, until the Shop
// (build step 11) and each item's renderer exist. The UI does not ask
// can_use_cosmetic: every paid id is simply locked.
export function isLocked(kind: 'pen' | 'ink' | 'paper', id: string): boolean {
  return stationeryTier(kind, id) !== 'free';
}

// What a picker sheet lists, in order: free first, then the Shop items.
// Graphite is not in the ink list: it comes only with Pencil.
export function pickerChoices(kind: 'pen' | 'ink' | 'paper'): { free: string[]; shop: string[] } {
  const ids = STATIONERY_IDS[kind].filter((id) => !(kind === 'ink' && id === 'graphite'));
  return {
    free: ids.filter((id) => !isLocked(kind, id)),
    shop: ids.filter((id) => isLocked(kind, id)),
  };
}

// COLORS ---------------------------------------------------------------------------
// Every ink and every paper, paid ones included, so the contrast test
// (stationery-core.test.mjs) covers the whole grid: every ink must reach
// 4.5:1 on every paper for small text.

// Ink black is the app's ink (#2C3A4A, PaperColors.ink), which every
// letter before D6 was drawn in. Postal red and graphite are a little
// deeper than PaperColors.postalRed / the old graphite so they pass on
// Kraft. The patterned inks have a plain base color until their renderers
// exist.
export const INK_COLORS: Record<InkId, string> = {
  black: '#2C3A4A',
  indigo: '#2E3A87',
  postal_red: '#963624',
  graphite: '#262626',
  marbled: '#4B3F72',
  pinstripe: '#1F4E5A',
  chevron: '#6A3D25',
  wave: '#1D5674',
};

// Plain is the paper letters have always been shown on (PaperColors.paperDark),
// so old letters look exactly the same. Lined is the same paper with
// ruled lines. Kraft is kept light enough for every ink.
export const PAPER_COLORS: Record<PaperId, string> = {
  plain: '#E2D5B8',
  lined: '#E2D5B8',
  kraft: '#E0CDA8',
  graph: '#E7E4D8',
  vellum: '#EFECE3',
  pastel_rose: '#F0DCD5',
  pastel_butter: '#F2E6BA',
  pastel_mint: '#DCE8D7',
  pastel_sky: '#D8E4EC',
};

// Lined paper's rules: a quiet blue-grey hairline. Decoration only (text
// contrast is measured against the paper).
export const RULE_COLOR = '#A9B6C0';
// Rule spacing for handwriting, in the canvas's own points (the reader
// scales it with the strokes, so the rules sit where the writer saw them).
export const HANDWRITING_RULE_SPACING = 36;

// Pencil: graphite, a little thinner than the ballpoint, slightly
// see-through, with grain that lifts up to PENCIL_GRAIN of what is left.
// Its faintest point (PENCIL_OPACITY * (1 - PENCIL_GRAIN)) still has to pass
// 4.5:1 on every paper; the contrast test checks that.
export const PENCIL_WIDTH_SCALE = 0.8;
export const PENCIL_OPACITY = 0.95;
export const PENCIL_GRAIN = 0.25;

// WHAT A LETTER LOOKS LIKE ----------------------------------------------------------

// The pens, inks and papers this build can draw. Anything else (an id from a
// newer app, or a paid item whose renderer doesn't exist yet) is drawn in
// the nearest free look.
const DRAWN = {
  pen: ['ballpoint', 'pencil'],
  ink: ['black', 'indigo', 'postal_red', 'graphite'],
  paper: ['plain', 'lined'],
} as const;

export type DrawnPen = (typeof DRAWN.pen)[number];
export type DrawnPaper = (typeof DRAWN.paper)[number];

export type LetterLook = {
  pen: DrawnPen | null; // null for typed letters
  ink: InkId;
  inkColor: string;
  paper: DrawnPaper;
  paperColor: string;
  fold: FoldId;
};

// The one fallback rule, used by Compose and the reader alike: unknown or
// not-yet-drawn pen -> Ballpoint, ink -> Ink black (Graphite with Pencil),
// paper -> Plain, fold -> Dart. Pencil is always graphite; graphite is only
// ever Pencil's.
export function letterLook(letter: {
  contentType: LetterType;
  pen?: string | null;
  ink?: string | null;
  paper?: string | null;
  fold?: string | null;
}): LetterLook {
  const pen: DrawnPen | null =
    letter.contentType === 'handwritten'
      ? (DRAWN.pen as readonly string[]).includes(letter.pen ?? '')
        ? (letter.pen as DrawnPen)
        : 'ballpoint'
      : null;
  let ink: InkId = (DRAWN.ink as readonly string[]).includes(letter.ink ?? '')
    ? (letter.ink as InkId)
    : 'black';
  if (pen === 'pencil') ink = 'graphite';
  else if (ink === 'graphite') ink = 'black';
  const paper: DrawnPaper = (DRAWN.paper as readonly string[]).includes(letter.paper ?? '')
    ? (letter.paper as DrawnPaper)
    : 'plain';
  return {
    pen,
    ink,
    inkColor: INK_COLORS[ink],
    paper,
    paperColor: PAPER_COLORS[paper],
    fold: foldOrDefault(letter.fold),
  };
}

// WCAG contrast ratio between two #RRGGBB colors.
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// A color drawn at some opacity over a background, as #RRGGBB.
export function blendOver(fg: string, bg: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map((i) => Math.round(alpha * ch(fg, i) + (1 - alpha) * ch(bg, i)))
      .map((v) => v.toString(16).padStart(2, '0').toUpperCase())
      .join('')
  );
}

// send_message's stationery errors, as the app shows them.
export type CosmeticFailure = 'locked' | 'invalid';

export function cosmeticFailureFromMessage(message: string): CosmeticFailure | null {
  if (message.includes('COSMETIC_LOCKED')) return 'locked';
  if (message.includes('INVALID_COSMETIC')) return 'invalid';
  return null;
}

export function cosmeticErrorText(failure: CosmeticFailure): string {
  return failure === 'locked'
    ? 'That paper, pen or ink is coming soon in the Shop. Pick another to send now.'
    : 'That paper, pen or ink can’t be used for this letter. Pick another and try again.';
}

// FOLDS -------------------------------------------------------------------------

export function isFoldId(id: unknown): id is FoldId {
  return typeof id === 'string' && (FOLD_IDS as readonly string[]).includes(id);
}

// Any stored or saved fold: missing or unknown (a newer app's) is a Dart.
export function foldOrDefault(id: unknown): FoldId {
  return isFoldId(id) ? id : DEFAULT_FOLD;
}

// THE SAVED COMPOSE STYLE ---------------------------------------------------------
// The sender's last choices, remembered per account on this device and
// loaded when Compose opens. One small JSON object under
// paper-trail:compose-style:<userId>: pen, ink, paper, fold and delivery.
// Keys this build doesn't know are kept when it saves. The key ends in
// :<userId>, so deleting the account clears it (appKeysForUser in
// settings-core.ts).

export type DeliveryChoice = 'standard' | 'express';

// The free pens, inks and papers a saved style may hold.
export type FreePen = 'ballpoint' | 'pencil';
// The ink the sender last picked; never graphite (that comes with Pencil),
// so switching from Pencil to another pen brings this ink back.
export type FreeInk = 'black' | 'indigo' | 'postal_red';
export type FreePaper = 'plain' | 'lined';

export type ComposeStyle = {
  pen: FreePen;
  ink: FreeInk;
  paper: FreePaper;
  fold: FoldId;
  delivery: DeliveryChoice;
};

export const DEFAULT_COMPOSE_STYLE: ComposeStyle = {
  pen: 'ballpoint',
  ink: 'black',
  paper: 'plain',
  fold: DEFAULT_FOLD,
  delivery: 'standard',
};

export function composeStyleKey(userId: string): string {
  return `paper-trail:compose-style:${userId}`;
}

function parseObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const isFreeOf = <T extends string>(kind: 'pen' | 'ink' | 'paper', id: unknown): id is T =>
  typeof id === 'string' && stationeryTier(kind, id) === 'free';

// What was saved, made safe: anything missing, corrupt, unknown or paid
// (locked) becomes the default (Ballpoint, Ink black, Plain, Dart,
// Standard). A saved graphite ink becomes Ink black: Pencil brings its own.
export function parseComposeStyle(raw: string | null | undefined): ComposeStyle {
  const saved = parseObject(raw);
  return {
    pen: isFreeOf<FreePen>('pen', saved.pen) ? saved.pen : DEFAULT_COMPOSE_STYLE.pen,
    ink:
      saved.ink !== 'graphite' && isFreeOf<FreeInk>('ink', saved.ink)
        ? saved.ink
        : DEFAULT_COMPOSE_STYLE.ink,
    paper: isFreeOf<FreePaper>('paper', saved.paper) ? saved.paper : DEFAULT_COMPOSE_STYLE.paper,
    fold: foldOrDefault(saved.fold),
    delivery: saved.delivery === 'express' ? 'express' : 'standard',
  };
}

// The ink this letter is written in: Pencil is always graphite; otherwise
// the sender's chosen ink.
export function composeInk(mode: LetterType, style: Pick<ComposeStyle, 'pen' | 'ink'>): InkId {
  return mode === 'handwritten' && style.pen === 'pencil' ? 'graphite' : style.ink;
}

// What send_message gets for this letter (typed letters send no pen).
export function composeStationery(mode: LetterType, style: ComposeStyle): Stationery {
  return resolveStationery(mode, {
    pen: style.pen,
    ink: composeInk(mode, style),
    paper: style.paper,
    fold: style.fold,
  });
}

// The delivery to use: a saved Express falls back to Standard for an
// account that can't use Express (today: anyone not a dev tester).
export function deliveryFor(saved: DeliveryChoice, expressAvailable: boolean): DeliveryChoice {
  return saved === 'express' && expressAvailable ? 'express' : 'standard';
}

// The JSON to store after a send: the new choices over whatever was there.
export function mergeComposeStyle(raw: string | null | undefined, style: ComposeStyle): string {
  return JSON.stringify({
    ...parseObject(raw),
    pen: style.pen,
    ink: style.ink,
    paper: style.paper,
    fold: style.fold,
    delivery: style.delivery,
  });
}
