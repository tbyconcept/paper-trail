// Run: npm run test:stationery  (node's built-in test runner, Node 22.18+; no packages).
// Plain JS so the app's typecheck skips it; Node strips the types from the
// .ts module it imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { FOLD_ART, foldArt } from '../components/plane-folds.ts';
import { appKeysForUser } from './settings-core.ts';
import {
  DEFAULT_COMPOSE_STYLE,
  FOLD_IDS,
  INK_COLORS,
  INK_IDS,
  PAPER_COLORS,
  PAPER_IDS,
  PENCIL_GRAIN,
  PENCIL_OPACITY,
  PEN_IDS,
  STATIONERY_IDS,
  STATIONERY_LABELS,
  blendOver,
  composeInk,
  composeStationery,
  contrastRatio,
  cosmeticErrorText,
  composeStyleKey,
  cosmeticFailureFromMessage,
  deliveryFor,
  foldOrDefault,
  isFoldId,
  isLocked,
  letterLook,
  mergeComposeStyle,
  parseComposeStyle,
  pickerChoices,
  resolveStationery,
  stationeryParams,
  stationeryTier,
} from './stationery-core.ts';

const MIGRATION = readFileSync(
  new URL('../../supabase/migrations/20261221120000_letter_stationery.sql', import.meta.url),
  'utf8',
);

// The quoted ids in a SQL fragment, in order.
function ids(sql) {
  return [...sql.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

// The id list of a CHECK constraint: "<name> check ( <column> in (...))".
function checkList(name) {
  const m = MIGRATION.match(new RegExp(`${name} check \\(\\s*\\w+ in \\(([^)]*)\\)`));
  assert.ok(m, `CHECK ${name} not found in the migration`);
  return ids(m[1]);
}

// cosmetic_tier()'s ids for one kind and tier.
function tierList(kind, tier) {
  const body = MIGRATION.match(
    /create function public\.cosmetic_tier[\s\S]*?\$\$([\s\S]*?)\$\$/,
  )[1];
  const lines = [
    ...body.matchAll(
      new RegExp(`p_kind = '${kind}' and p_id in \\(([^)]*)\\) then '${tier}'`, 'g'),
    ),
  ];
  return lines.flatMap((m) => ids(m[1]));
}

const sorted = (list) => [...list].sort();

test('the app’s ids match the table’s CHECK constraints exactly', () => {
  assert.deepEqual(checkList('messages_pen_style_check'), [...PEN_IDS]);
  assert.deepEqual(checkList('messages_ink_color_check'), [...INK_IDS]);
  assert.deepEqual(checkList('messages_paper_style_check'), [...PAPER_IDS]);
  assert.deepEqual(checkList('messages_fold_check'), [...FOLD_IDS]);
});

test('free/paid matches the server’s cosmetic_tier() for every kind', () => {
  for (const kind of ['pen', 'ink', 'paper', 'fold']) {
    const free = STATIONERY_IDS[kind].filter((id) => stationeryTier(kind, id) === 'free');
    const paid = STATIONERY_IDS[kind].filter((id) => stationeryTier(kind, id) === 'paid');
    assert.deepEqual(sorted(tierList(kind, 'free')), sorted(free), `${kind} free`);
    assert.deepEqual(sorted(tierList(kind, 'paid')), sorted(paid), `${kind} paid`);
  }
});

test('the owner’s free and paid sets', () => {
  const free = (kind) => STATIONERY_IDS[kind].filter((id) => stationeryTier(kind, id) === 'free');
  assert.deepEqual(free('pen'), ['ballpoint', 'pencil']);
  assert.deepEqual(free('ink'), ['black', 'indigo', 'postal_red', 'graphite']);
  assert.deepEqual(free('paper'), ['plain', 'lined']);
  assert.deepEqual(free('fold'), ['dart', 'glider', 'needle', 'swallow', 'delta', 'stunt']);
  assert.equal(stationeryTier('pen', 'fountain'), 'paid');
  assert.equal(stationeryTier('ink', 'marbled'), 'paid');
  assert.equal(stationeryTier('paper', 'pastel_sky'), 'paid');
  assert.equal(stationeryTier('ink', 'gold'), null);
  assert.equal(stationeryTier('fold', 'ballpoint'), null);
});

test('defaults: Ballpoint, Ink black, Plain, Dart; typed letters have no pen', () => {
  assert.deepEqual(resolveStationery('handwritten'), {
    pen: 'ballpoint',
    ink: 'black',
    paper: 'plain',
    fold: 'dart',
  });
  assert.deepEqual(resolveStationery('typed'), {
    pen: null,
    ink: 'black',
    paper: 'plain',
    fold: 'dart',
  });
  assert.equal(resolveStationery('typed', { pen: 'pencil', ink: 'indigo' }).pen, null);
  assert.equal(resolveStationery('typed', { pen: 'pencil', ink: 'indigo' }).ink, 'indigo');
});

test('Pencil always writes in graphite; graphite only with Pencil', () => {
  assert.equal(
    resolveStationery('handwritten', { pen: 'pencil', ink: 'postal_red' }).ink,
    'graphite',
  );
  assert.equal(
    resolveStationery('handwritten', { pen: 'ballpoint', ink: 'graphite' }).ink,
    'black',
  );
  assert.equal(resolveStationery('typed', { ink: 'graphite' }).ink, 'black');
});

test('send_message parameters', () => {
  assert.deepEqual(stationeryParams(resolveStationery('typed')), {
    p_pen_style: null,
    p_ink_color: 'black',
    p_paper_style: 'plain',
    p_fold: 'dart',
  });
  assert.deepEqual(
    stationeryParams(resolveStationery('handwritten', { fold: 'swallow', paper: 'lined' })),
    { p_pen_style: 'ballpoint', p_ink_color: 'black', p_paper_style: 'lined', p_fold: 'swallow' },
  );
});

test('letterLook: old letters (Ballpoint, Ink black, Plain) look as before', () => {
  const theme = readFileSync(new URL('../constants/theme.ts', import.meta.url), 'utf8');
  const tok = (name) => theme.match(new RegExp(`^\\s*${name}: '(#[0-9A-Fa-f]{6})'`, 'm'))[1];
  const typed = letterLook({ contentType: 'typed', pen: null, ink: 'black', paper: 'plain' });
  assert.deepEqual(typed, {
    pen: null,
    ink: 'black',
    inkColor: tok('ink'),
    paper: 'plain',
    paperColor: tok('paperDark'),
    fold: 'dart',
  });
  const hand = letterLook({
    contentType: 'handwritten',
    pen: 'ballpoint',
    ink: 'black',
    paper: 'plain',
  });
  assert.equal(hand.pen, 'ballpoint');
  assert.equal(hand.inkColor, tok('ink'));
  assert.equal(hand.paperColor, tok('paperDark'));
});

test('letterLook: unknown or not-yet-drawn ids fall back to the nearest free look', () => {
  // Missing everything (a sealed letter, or columns this build lacks).
  assert.deepEqual(letterLook({ contentType: 'handwritten' }), {
    pen: 'ballpoint',
    ink: 'black',
    inkColor: INK_COLORS.black,
    paper: 'plain',
    paperColor: PAPER_COLORS.plain,
    fold: 'dart',
  });
  for (const pen of ['fountain', 'brush', 'marker', 'dip', 'quill', '', null, '__proto__']) {
    assert.equal(letterLook({ contentType: 'handwritten', pen }).pen, 'ballpoint', String(pen));
  }
  for (const ink of ['marbled', 'pinstripe', 'chevron', 'wave', 'gold_leaf', null, 'toString']) {
    assert.equal(letterLook({ contentType: 'typed', ink }).ink, 'black', String(ink));
    // ...and graphite when the pen is Pencil.
    assert.equal(letterLook({ contentType: 'handwritten', pen: 'pencil', ink }).ink, 'graphite');
  }
  for (const paper of ['kraft', 'graph', 'vellum', 'pastel_rose', 'papyrus', null]) {
    assert.equal(letterLook({ contentType: 'typed', paper }).paper, 'plain', String(paper));
  }
  assert.equal(letterLook({ contentType: 'typed', fold: 'jet' }).fold, 'dart');
  // Free looks are kept.
  const lined = letterLook({
    contentType: 'typed',
    ink: 'postal_red',
    paper: 'lined',
    fold: 'delta',
  });
  assert.deepEqual(
    [lined.ink, lined.inkColor, lined.paper, lined.fold],
    ['postal_red', INK_COLORS.postal_red, 'lined', 'delta'],
  );
  assert.equal(
    letterLook({ contentType: 'handwritten', pen: 'ballpoint', ink: 'indigo' }).ink,
    'indigo',
  );
});

test('letterLook: Pencil is always graphite, graphite only with Pencil, typed has no pen', () => {
  assert.equal(
    letterLook({ contentType: 'handwritten', pen: 'pencil', ink: 'indigo' }).ink,
    'graphite',
  );
  assert.equal(
    letterLook({ contentType: 'handwritten', pen: 'ballpoint', ink: 'graphite' }).ink,
    'black',
  );
  assert.equal(letterLook({ contentType: 'typed', pen: 'pencil', ink: 'graphite' }).ink, 'black');
  assert.equal(letterLook({ contentType: 'typed', pen: 'pencil' }).pen, null);
});

test('free / paid split: names for every id, Shop items locked, graphite not pickable', () => {
  for (const kind of ['pen', 'ink', 'paper']) {
    const ids = STATIONERY_IDS[kind];
    assert.deepEqual(Object.keys(STATIONERY_LABELS[kind]).sort(), [...ids].sort(), kind);
    for (const id of ids) {
      assert.equal(isLocked(kind, id), stationeryTier(kind, id) === 'paid', `${kind} ${id}`);
    }
  }
  assert.deepEqual(pickerChoices('pen'), {
    free: ['ballpoint', 'pencil'],
    shop: ['fountain', 'brush', 'marker', 'dip'],
  });
  assert.deepEqual(pickerChoices('ink'), {
    free: ['black', 'indigo', 'postal_red'],
    shop: ['marbled', 'pinstripe', 'chevron', 'wave'],
  });
  assert.deepEqual(pickerChoices('paper'), {
    free: ['plain', 'lined'],
    shop: ['kraft', 'graph', 'vellum', 'pastel_rose', 'pastel_butter', 'pastel_mint', 'pastel_sky'],
  });
  assert.equal(STATIONERY_LABELS.ink.black, 'Ink black');
  assert.equal(STATIONERY_LABELS.ink.postal_red, 'Postal red');
  assert.equal(STATIONERY_LABELS.pen.dip, 'Dip pen');
  assert.equal(isLocked('ink', 'not_an_ink'), true);
});

test('contrast: every ink on every paper reaches 4.5:1 (Pencil at its faintest)', () => {
  assert.equal(contrastRatio('#000000', '#FFFFFF').toFixed(1), '21.0');
  const faintest = PENCIL_OPACITY * (1 - PENCIL_GRAIN);
  const rows = [];
  for (const ink of INK_IDS) {
    for (const paper of PAPER_IDS) {
      const paperColor = PAPER_COLORS[paper];
      assert.match(INK_COLORS[ink], /^#[0-9A-F]{6}$/);
      assert.match(paperColor, /^#[0-9A-F]{6}$/);
      const drawn =
        ink === 'graphite' ? blendOver(INK_COLORS.graphite, paperColor, faintest) : INK_COLORS[ink];
      const ratio = contrastRatio(drawn, paperColor);
      rows.push([ratio, ink, paper]);
      assert.ok(ratio >= 4.5, `${ink} on ${paper}: ${ratio.toFixed(2)}:1`);
    }
  }
  rows.sort((a, b) => a[0] - b[0]);
  console.log(
    'worst pairs:',
    rows
      .slice(0, 5)
      .map(([r, i, p]) => `${i}/${p} ${r.toFixed(2)}`)
      .join(', '),
  );
});

test('stationery errors map to friendly text, never the raw code', () => {
  assert.equal(cosmeticFailureFromMessage('COSMETIC_LOCKED'), 'locked');
  assert.equal(cosmeticFailureFromMessage('ERROR: INVALID_COSMETIC'), 'invalid');
  assert.equal(cosmeticFailureFromMessage('SEND_LIMIT_EXCEEDED'), null);
  for (const failure of ['locked', 'invalid']) {
    const text = cosmeticErrorText(failure);
    assert.ok(text.length > 20);
    assert.doesNotMatch(text, /COSMETIC|INVALID|_/);
  }
  assert.match(cosmeticErrorText('locked'), /coming soon in the Shop/);
});

// ---- Folds and the saved Compose style (D6 PR 2) ----

test('fold ids: known ids pass, anything else falls back to dart', () => {
  for (const id of FOLD_IDS) {
    assert.equal(isFoldId(id), true);
    assert.equal(foldOrDefault(id), id);
  }
  for (const bad of [null, undefined, '', 'Dart', 'jet', '__proto__', 'toString', 3, {}]) {
    assert.equal(isFoldId(bad), false, String(bad));
    assert.equal(foldOrDefault(bad), 'dart', String(bad));
  }
});

test('plane-folds: one drawing per fold, unknown folds draw as dart', () => {
  assert.deepEqual(Object.keys(FOLD_ART).sort(), [...FOLD_IDS].sort());
  const fills = new Set();
  for (const id of FOLD_IDS) {
    const art = FOLD_ART[id];
    assert.ok(art.label.length > 0);
    assert.match(art.icon.fill, /^M[\d .LZ-]+Z$/);
    assert.ok(art.icon.creases.length > 0);
    assert.match(art.glyph, /^M[\d .LZ-]+Z$/);
    fills.add(art.icon.fill);
    assert.equal(foldArt(id), art);
  }
  assert.equal(fills.size, FOLD_IDS.length, 'every fold looks different');
  for (const bad of [null, undefined, '', 'jet', '__proto__', 'constructor']) {
    assert.equal(foldArt(bad), FOLD_ART.dart, String(bad));
  }
});

const DEFAULTS = {
  pen: 'ballpoint',
  ink: 'black',
  paper: 'plain',
  fold: 'dart',
  delivery: 'standard',
};

test('saved style: missing or corrupt values give the defaults', () => {
  assert.deepEqual(DEFAULT_COMPOSE_STYLE, DEFAULTS);
  for (const raw of [null, undefined, '', 'not json', '{', '[]', '"dart"', '42', 'null', '{}']) {
    assert.deepEqual(parseComposeStyle(raw), DEFAULTS, String(raw));
  }
  assert.deepEqual(parseComposeStyle('{"pen":7,"ink":[],"paper":{},"fold":7}'), DEFAULTS);
});

test('saved style: free choices come back as saved', () => {
  const saved = {
    pen: 'pencil',
    ink: 'postal_red',
    paper: 'lined',
    fold: 'swallow',
    delivery: 'express',
  };
  assert.deepEqual(parseComposeStyle(JSON.stringify(saved)), saved);
  assert.deepEqual(
    parseComposeStyle('{"pen":"ballpoint","ink":"indigo","paper":"plain","fold":"delta"}'),
    { ...DEFAULTS, ink: 'indigo', fold: 'delta' },
  );
});

test('saved style: unknown or locked (Shop) ids fall back to the defaults', () => {
  assert.deepEqual(
    parseComposeStyle(
      '{"pen":"fountain","ink":"marbled","paper":"kraft","fold":"jet","delivery":"rocket"}',
    ),
    DEFAULTS,
  );
  assert.deepEqual(
    parseComposeStyle('{"pen":"quill","ink":"gold","paper":"papyrus","fold":"stunt"}'),
    { ...DEFAULTS, fold: 'stunt' },
  );
  assert.equal(parseComposeStyle('{"pen":"__proto__"}').pen, 'ballpoint');
  assert.equal(parseComposeStyle('{"paper":"pastel_sky"}').paper, 'plain');
});

test('saved style: Pencil writes in graphite; other pens bring back the last ink', () => {
  // Pencil with a remembered ink: graphite in Handwrite, the ink in Type.
  const style = parseComposeStyle('{"pen":"pencil","ink":"indigo"}');
  assert.equal(composeInk('handwritten', style), 'graphite');
  assert.equal(composeInk('typed', style), 'indigo');
  // Switching from Pencil to Ballpoint: the last non-graphite ink returns.
  assert.equal(composeInk('handwritten', { ...style, pen: 'ballpoint' }), 'indigo');
  // A saved graphite is not a pickable ink: it becomes Ink black.
  const graphite = parseComposeStyle('{"pen":"pencil","ink":"graphite"}');
  assert.equal(graphite.ink, 'black');
  assert.equal(composeInk('handwritten', graphite), 'graphite');
  assert.equal(composeInk('handwritten', { ...graphite, pen: 'ballpoint' }), 'black');
});

test('saved style: what gets sent (typed letters send no pen; Pencil sends graphite)', () => {
  const style = {
    pen: 'pencil',
    ink: 'postal_red',
    paper: 'lined',
    fold: 'glider',
    delivery: 'standard',
  };
  assert.deepEqual(stationeryParams(composeStationery('handwritten', style)), {
    p_pen_style: 'pencil',
    p_ink_color: 'graphite',
    p_paper_style: 'lined',
    p_fold: 'glider',
  });
  assert.deepEqual(stationeryParams(composeStationery('typed', style)), {
    p_pen_style: null,
    p_ink_color: 'postal_red',
    p_paper_style: 'lined',
    p_fold: 'glider',
  });
  assert.deepEqual(stationeryParams(composeStationery('handwritten', DEFAULT_COMPOSE_STYLE)), {
    p_pen_style: 'ballpoint',
    p_ink_color: 'black',
    p_paper_style: 'plain',
    p_fold: 'dart',
  });
});

test('saved style: Express falls back to Standard once it is no longer allowed', () => {
  assert.equal(deliveryFor('express', true), 'express');
  assert.equal(deliveryFor('express', false), 'standard');
  assert.equal(deliveryFor('standard', true), 'standard');
  assert.equal(deliveryFor('standard', false), 'standard');
});

test('saved style: saving writes all five choices and keeps keys it does not know', () => {
  const style = {
    pen: 'pencil',
    ink: 'indigo',
    paper: 'lined',
    fold: 'stunt',
    delivery: 'express',
  };
  const merged = JSON.parse(mergeComposeStyle('{"pen":"brush","sticker":"star"}', style));
  assert.deepEqual(merged, { ...style, sticker: 'star' });
  assert.deepEqual(JSON.parse(mergeComposeStyle('corrupt', DEFAULT_COMPOSE_STYLE)), DEFAULTS);
  assert.deepEqual(parseComposeStyle(mergeComposeStyle(null, style)), style);
});

test('saved style: per-account key, cleared with the account', () => {
  assert.equal(composeStyleKey('u1'), 'paper-trail:compose-style:u1');
  const keys = [composeStyleKey('u1'), composeStyleKey('u2'), 'other:compose-style:u1'];
  assert.deepEqual(appKeysForUser(keys, 'u1'), ['paper-trail:compose-style:u1']);
});
