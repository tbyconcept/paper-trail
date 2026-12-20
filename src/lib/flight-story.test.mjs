// Run: npm run test:flight-story  (node's built-in test runner; no packages).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  LEGEND_LABELS,
  STORY_MARKER_TYPES,
  flightLogLine,
  flightLogRefreshMs,
  legendTypes,
  storyMarkers,
} from './flight-story.ts';

const row = (id, event_type, at, variant) => ({
  id,
  event_type,
  progress_at_trigger: at,
  occurred_at: '2026-01-01T00:00:00Z',
  detail: variant ? { variant } : null,
  is_real_weather: false,
});

test('every story moment has three different wordings', () => {
  for (const type of STORY_MARKER_TYPES) {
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
  for (const type of STORY_MARKER_TYPES) {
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
  for (const type of STORY_MARKER_TYPES) {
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
