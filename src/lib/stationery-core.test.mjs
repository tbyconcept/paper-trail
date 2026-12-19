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
  INK_IDS,
  PAPER_IDS,
  PEN_IDS,
  STATIONERY_IDS,
  cosmeticErrorText,
  composeStyleKey,
  cosmeticFailureFromMessage,
  deliveryFor,
  foldOrDefault,
  inkDrawColor,
  isFoldId,
  mergeComposeStyle,
  parseComposeStyle,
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

test('Ink black still draws the app’s ink, so old letters look the same', () => {
  const theme = readFileSync(new URL('../constants/theme.ts', import.meta.url), 'utf8');
  const appInk = theme.match(/^\s*ink: '(#[0-9A-Fa-f]{6})'/m)[1];
  assert.equal(inkDrawColor('black'), appInk);
  assert.equal(inkDrawColor(null), appInk);
  assert.equal(inkDrawColor(undefined), appInk);
  assert.equal(inkDrawColor('from_a_newer_app'), appInk);
  assert.equal(inkDrawColor('postal_red'), '#B5432E');
  for (const id of INK_IDS) assert.match(inkDrawColor(id), /^#[0-9A-F]{6}$/);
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

test('saved style: missing or corrupt values give the defaults', () => {
  for (const raw of [null, undefined, '', 'not json', '{', '[]', '"dart"', '42', 'null']) {
    assert.deepEqual(parseComposeStyle(raw), DEFAULT_COMPOSE_STYLE, String(raw));
  }
  assert.deepEqual(DEFAULT_COMPOSE_STYLE, { fold: 'dart', delivery: 'standard' });
});

test('saved style: unknown fold becomes dart, delivery read strictly', () => {
  assert.deepEqual(parseComposeStyle('{"fold":"swallow","delivery":"express"}'), {
    fold: 'swallow',
    delivery: 'express',
  });
  assert.deepEqual(parseComposeStyle('{"fold":"jet","delivery":"express"}'), {
    fold: 'dart',
    delivery: 'express',
  });
  assert.deepEqual(parseComposeStyle('{"fold":"delta","delivery":"rocket"}'), {
    fold: 'delta',
    delivery: 'standard',
  });
  assert.deepEqual(parseComposeStyle('{"fold":7}'), DEFAULT_COMPOSE_STYLE);
});

test('saved style: Express falls back to Standard once it is no longer allowed', () => {
  assert.equal(deliveryFor('express', true), 'express');
  assert.equal(deliveryFor('express', false), 'standard');
  assert.equal(deliveryFor('standard', true), 'standard');
  assert.equal(deliveryFor('standard', false), 'standard');
});

test('saved style: saving keeps other keys (room for pen, ink and paper)', () => {
  const merged = JSON.parse(
    mergeComposeStyle('{"pen":"brush","fold":"dart"}', { fold: 'stunt', delivery: 'express' }),
  );
  assert.deepEqual(merged, { pen: 'brush', fold: 'stunt', delivery: 'express' });
  assert.deepEqual(JSON.parse(mergeComposeStyle('corrupt', DEFAULT_COMPOSE_STYLE)), {
    fold: 'dart',
    delivery: 'standard',
  });
  assert.deepEqual(
    parseComposeStyle(mergeComposeStyle(null, { fold: 'needle', delivery: 'standard' })),
    {
      fold: 'needle',
      delivery: 'standard',
    },
  );
});

test('saved style: per-account key, cleared with the account', () => {
  assert.equal(composeStyleKey('u1'), 'paper-trail:compose-style:u1');
  const keys = [composeStyleKey('u1'), composeStyleKey('u2'), 'other:compose-style:u1'];
  assert.deepEqual(appKeysForUser(keys, 'u1'), ['paper-trail:compose-style:u1']);
});
