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

// The colour each ink draws in. Ink black is the app's ink (#2C3A4A,
// PaperColors.ink), which every letter before D6 was drawn in, so existing
// letters look exactly the same. The patterned inks get their own
// renderers in a later step; until then they draw in Ink black.
const INK_DRAW_COLOR: Record<InkId, string> = {
  black: '#2C3A4A',
  indigo: '#2E3A87',
  postal_red: '#B5432E',
  graphite: '#5B5B5B',
  marbled: '#2C3A4A',
  pinstripe: '#2C3A4A',
  chevron: '#2C3A4A',
  wave: '#2C3A4A',
};

// Any ink id, including null (a letter still sealed in flight) or an id
// this build doesn't know (a newer app's): falls back to Ink black.
export function inkDrawColor(ink: string | null | undefined): string {
  return (ink && INK_DRAW_COLOR[ink as InkId]) || INK_DRAW_COLOR.black;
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
// paper-trail:compose-style:<userId>, so later steps can add pen, ink and
// paper; keys this build doesn't know are kept when it saves. The key ends
// in :<userId>, so deleting the account clears it (appKeysForUser in
// settings-core.ts).

export type DeliveryChoice = 'standard' | 'express';

export type ComposeStyle = {
  fold: FoldId;
  delivery: DeliveryChoice;
};

export const DEFAULT_COMPOSE_STYLE: ComposeStyle = { fold: DEFAULT_FOLD, delivery: 'standard' };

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

// What was saved, made safe: anything missing, corrupt or unknown becomes
// the default (Dart, Standard).
export function parseComposeStyle(raw: string | null | undefined): ComposeStyle {
  const saved = parseObject(raw);
  return {
    fold: foldOrDefault(saved.fold),
    delivery: saved.delivery === 'express' ? 'express' : 'standard',
  };
}

// The delivery to use: a saved Express falls back to Standard for an
// account that can't use Express (today: anyone not a dev tester).
export function deliveryFor(saved: DeliveryChoice, expressAvailable: boolean): DeliveryChoice {
  return saved === 'express' && expressAvailable ? 'express' : 'standard';
}

// The JSON to store after a send: the new choices over whatever was there.
export function mergeComposeStyle(raw: string | null | undefined, style: ComposeStyle): string {
  return JSON.stringify({ ...parseObject(raw), fold: style.fold, delivery: style.delivery });
}
