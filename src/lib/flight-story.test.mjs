// Run: npm run test:flight-story  (node's built-in test runner; no packages).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  LEGEND_LABELS,
  SLOWED_BY_WEATHER,
  STORY_MARKER_TYPES,
  flightLogLine,
  flightLogRefreshMs,
  formatDelayMinutes,
  hasRealWeather,
  legendTypes,
  storyMarkers,
} from './flight-story.ts';

// The story moments the server writes (real weather is tested below).
const STORY_TYPES = ['tree', 'bird', 'wind', 'rain', 'thermal'];

const row = (id, event_type, at, variant) => ({
  id,
  event_type,
  progress_at_trigger: at,
  occurred_at: '2026-01-01T00:00:00Z',
  detail: variant ? { variant } : null,
  is_real_weather: false,
});

test('every story moment has three different wordings', () => {
  for (const type of STORY_TYPES) {
    const lines = [1, 2, 3].map((variant) => flightLogLine(row('x', type, 0.5, variant)));
    assert.equal(new Set(lines).size, 3, type);
    for (const line of lines) assert.ok(line.length > 0);
  }
});

test('departed, landed, and an unknown variant', () => {
  assert.equal(flightLogLine(row('a', 'departed', 0)), 'Departed');
  assert.equal(flightLogLine(row('b', 'landed', 1)), 'Landed');
  assert.equal(flightLogLine(row('c', 'bird', 0.3, 9)), flightLogLine(row('c', 'bird', 0.3, 1)));
  assert.equal(flightLogLine(row('c', 'bird', 0.3)), flightLogLine(row('c', 'bird', 0.3, 1)));
});

test('lines are fixed text: nothing from the row besides the variant reaches them', () => {
  for (const type of STORY_TYPES) {
    const plain = flightLogLine(row('x', type, 0.5, 2));
    const noisy = flightLogLine({
      ...row('y', type, 0.9, 2),
      detail: { variant: 2, place: 'Toronto', lat: 43.7, lon: -79.4 },
    });
    assert.equal(noisy, plain);
    assert.doesNotMatch(noisy, /Toronto|43\.7|-79/);
  }
});

test('no line claims a change of speed (story moments never change timing)', () => {
  for (const type of STORY_TYPES) {
    for (const variant of [1, 2, 3]) {
      assert.doesNotMatch(
        flightLogLine(row('x', type, 0.5, variant)),
        /speed|faster|slower|delay/i,
      );
    }
  }
});

test('markers: story moments only, in route order, clamped', () => {
  const markers = storyMarkers([
    row('1', 'departed', 0),
    row('2', 'thermal', 0.7, 1),
    row('3', 'tree', 0.1, 2),
    row('4', 'landed', 1),
    row('5', 'bird', 1.2, 1),
  ]);
  assert.deepEqual(
    markers.map((m) => [m.id, m.type, m.at]),
    [
      ['3', 'tree', 0.1],
      ['2', 'thermal', 0.7],
      ['5', 'bird', 1],
    ],
  );
});

test('legend lists only the kinds on this flight', () => {
  assert.deepEqual(legendTypes([]), []);
  const types = legendTypes(
    storyMarkers([row('1', 'thermal', 0.7, 1), row('2', 'tree', 0.1, 1), row('3', 'tree', 0.2, 1)]),
  );
  assert.deepEqual(types, ['tree', 'thermal']);
  for (const type of STORY_MARKER_TYPES) assert.ok(LEGEND_LABELS[type]);
});

test('polling: Express every 5 s, Standard every 30 s, nothing once landed', () => {
  assert.equal(flightLogRefreshMs('express', false), 5000);
  assert.equal(flightLogRefreshMs('standard', false), 30000);
  assert.equal(flightLogRefreshMs('standard', true), null);
});

// --- real weather (step 9, PR 2) ---------------------------------------------------------------
const weather = (id, event_type, at, severity, delay_min) => ({
  ...row(id, event_type, at),
  detail: { severity, delay_min },
  is_real_weather: true,
});

test('real weather lines: condition + severity + minutes', () => {
  assert.equal(
    flightLogLine(weather('w', 'wind', 0.3, 'strong', 45)),
    'Strong headwinds, about 45 min slower',
  );
  assert.equal(
    flightLogLine(weather('w', 'wind', 0.3, 'light', 5)),
    'Light headwinds, about 5 min slower',
  );
  assert.equal(
    flightLogLine(weather('w', 'wind', 0.3, 'moderate', 90)),
    'Moderate headwinds, about 1 h 30 min slower',
  );
  assert.equal(
    flightLogLine(weather('r', 'rain', 0.3, 'light', 10)),
    'Light rain, about 10 min slower',
  );
  assert.equal(
    flightLogLine(weather('r', 'rain', 0.3, 'strong', 120)),
    'Heavy rain, about 2 h slower',
  );
  assert.equal(
    flightLogLine(weather('s', 'storm', 0.3, 'strong', 1440)),
    'Severe thunderstorms, about 24 h slower',
  );
  assert.equal(
    flightLogLine(weather('s', 'storm', 0.3, 'moderate', 20)),
    'Thunderstorms, about 20 min slower',
  );
  // The dev button's 1-minute labels, and a missing or odd detail.
  assert.equal(
    flightLogLine(weather('d', 'wind', 0.9, 'moderate', 1)),
    'Moderate headwinds, about 1 min slower',
  );
  assert.equal(
    flightLogLine(weather('x', 'wind', 0.3, 'epic', null)),
    'Moderate headwinds, a little slower',
  );
  assert.equal(
    flightLogLine({ ...weather('x', 'rain', 0.3), detail: null }),
    'Steady rain, a little slower',
  );
});

test('real weather lines never name a place, whatever the detail holds', () => {
  const line = flightLogLine({
    ...weather('w', 'wind', 0.3, 'strong', 45),
    detail: { severity: 'strong', delay_min: 45, place: 'Toronto', lat: 43.7, lon: -79.4 },
  });
  assert.equal(line, 'Strong headwinds, about 45 min slower');
  assert.doesNotMatch(line, /Toronto|43\.7|-79/);
});

test('Express stylized wind and rain stay story lines (no minutes)', () => {
  assert.equal(flightLogLine(row('e', 'wind', 0.4, 2)), 'Buffeted by a gusty crosswind');
  assert.doesNotMatch(flightLogLine(row('e', 'rain', 0.4, 1)), /slower/);
});

test('formatDelayMinutes', () => {
  assert.equal(formatDelayMinutes(5), '5 min');
  assert.equal(formatDelayMinutes(59), '59 min');
  assert.equal(formatDelayMinutes(60), '1 h');
  assert.equal(formatDelayMinutes(135), '2 h 15 min');
});

test('markers: real weather as headwind / storm diamonds and the rain dot; legend in order', () => {
  const rows = [
    row('1', 'departed', 0),
    weather('2', 'storm', 0.6, 'strong', 30),
    row('3', 'tree', 0.1, 1),
    weather('4', 'wind', 0.3, 'moderate', 15),
    weather('5', 'rain', 0.45, 'light', 5),
    row('6', 'wind', 0.2, 1), // an Express crosswind stays a crosswind
  ];
  assert.deepEqual(
    storyMarkers(rows).map((m) => [m.id, m.type]),
    [
      ['3', 'tree'],
      ['6', 'wind'],
      ['4', 'headwind'],
      ['5', 'rain'],
      ['2', 'storm'],
    ],
  );
  assert.deepEqual(legendTypes(storyMarkers(rows)), ['tree', 'wind', 'headwind', 'rain', 'storm']);
  assert.equal(LEGEND_LABELS.headwind, 'Headwinds');
  assert.equal(LEGEND_LABELS.storm, 'Thunderstorms');
});

test('hasRealWeather: only real wind / rain / storm rows count', () => {
  assert.equal(hasRealWeather(null), false);
  assert.equal(hasRealWeather([row('1', 'wind', 0.2, 1), row('2', 'rain', 0.3, 1)]), false);
  assert.equal(
    hasRealWeather([row('1', 'tree', 0.2, 1), weather('2', 'rain', 0.3, 'light', 5)]),
    true,
  );
  assert.equal(SLOWED_BY_WEATHER, 'slowed by weather');
});
