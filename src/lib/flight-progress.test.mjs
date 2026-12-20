// Run: npm run test:flight-progress  (node's built-in test runner; no packages).
// The same maths as public.flight_progress_at (20261222120000); the SQL suite
// flight_story_tests.sql checks the server side with the same numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  arrivalMs,
  flightTiming,
  forgetShownProgress,
  lastShownProgress,
  nextShownProgress,
  progressAt,
  rememberShownProgress,
  shownProgress,
} from './flight-progress.ts';

const T0 = Date.parse('2026-01-01T00:00:00Z');
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('default anchor is the old formula', () => {
  const timing = flightTiming({ departed_at: new Date(T0).toISOString(), duration_ms: 100_000 });
  assert.equal(timing.anchor, 0);
  assert.equal(timing.anchorAtMs, T0);
  for (const s of [0, 1, 25, 50, 99.9]) close(progressAt(timing, T0 + s * 1000), s / 100);
  assert.equal(progressAt(timing, T0 - 5000), 0);
  assert.equal(progressAt(timing, T0 + 100_000), 1);
  assert.equal(progressAt(timing, T0 + 500_000), 1);
  assert.equal(arrivalMs(timing), T0 + 100_000);
});

// 0..100 s, re-anchored at 40% at t = 50 s and stretched to arrive at 110 s:
// the server's test flight (flight_story_tests.sql section 7).
const anchored = flightTiming({
  departed_at: new Date(T0).toISOString(),
  duration_ms: 110_000,
  progress_anchor: 0.4,
  progress_anchor_at: new Date(T0 + 50_000).toISOString(),
});

test('anchored: same values as the server', () => {
  close(progressAt(anchored, T0 + 50_000), 0.4);
  close(progressAt(anchored, T0 + 80_000), 0.7);
  close(progressAt(anchored, T0 + 25_000), 0.2);
  assert.equal(arrivalMs(anchored), T0 + 110_000);
  assert.equal(progressAt(anchored, T0 + 110_000), 1);
});

test('re-timing never moves the plane back at the moment it happens', () => {
  // Before: 0..100 s. At t = 50 s (progress 0.5) a delay of 20 s is added.
  const before = flightTiming({ departed_at: new Date(T0).toISOString(), duration_ms: 100_000 });
  const at = T0 + 50_000;
  const p = progressAt(before, at);
  const after = flightTiming({
    departed_at: new Date(T0).toISOString(),
    duration_ms: 120_000,
    progress_anchor: p,
    progress_anchor_at: new Date(at).toISOString(),
  });
  close(progressAt(after, at), p);
  // ...and only slows it from then on.
  for (let s = 51; s < 120; s++) {
    assert.ok(progressAt(after, T0 + s * 1000) <= progressAt(before, T0 + s * 1000) + 1e-12);
  }
});

test('progress never decreases over an anchored flight', () => {
  let previous = -1;
  for (let ms = -5000; ms <= 120_000; ms += 250) {
    const p = progressAt(anchored, T0 + ms);
    assert.ok(p >= previous, `went back at ${ms} ms`);
    assert.ok(p >= 0 && p <= 1);
    previous = p;
  }
});

test('what is shown never goes down, even with stale timing', () => {
  // The screen showed 0.5 from the old timing; the refreshed timing says 0.48
  // for a moment (it was read 30 s late). The plane pauses instead of stepping back.
  const stale = flightTiming({
    departed_at: new Date(T0).toISOString(),
    duration_ms: 200_000,
    progress_anchor: 0.48,
    progress_anchor_at: new Date(T0 + 96_000).toISOString(),
  });
  assert.equal(nextShownProgress(0.5, stale, T0 + 96_000), 0.5);
  assert.ok(nextShownProgress(0.5, stale, T0 + 150_000) > 0.5);
  assert.equal(nextShownProgress(0.2, stale, T0 + 500_000), 1);
});

// A weather delay as the server applies it: re-anchor at the current progress
// at time `at`, add `addMs` to the duration (flight_add_delay_internal).
function delayed(timing, at, addMs) {
  return {
    ...timing,
    anchor: progressAt(timing, at),
    anchorAtMs: at,
    durationMs: timing.durationMs + addMs,
  };
}

test('a weather delay never moves the plane back, at the moment or after', () => {
  let timing = flightTiming({
    departed_at: new Date(T0).toISOString(),
    duration_ms: 30 * 3600_000,
  });
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let t = T0;
  for (let i = 0; i < 300; i++) {
    t += rand() * 600_000;
    const before = progressAt(timing, t);
    const beforeLater = progressAt(timing, t + 3600_000);
    timing = delayed(timing, t, Math.floor(rand() * 900_000));
    close(progressAt(timing, t), before); // no jump
    assert.ok(progressAt(timing, t + 3600_000) <= beforeLater + 1e-12); // only slower
  }
});

test('the app read a delay late: the shown progress pauses instead of stepping back', () => {
  forgetShownProgress();
  const old = flightTiming({ departed_at: new Date(T0).toISOString(), duration_ms: 100_000 });
  const fresh = delayed(old, T0 + 40_000, 20_000); // the server re-timed at 40 s
  const shownAt50 = shownProgress('L', old, T0 + 50_000); // still on the old timing: 0.5
  close(shownAt50, 0.5);
  assert.ok(progressAt(fresh, T0 + 51_000) < 0.5); // the fresh timing is behind
  assert.equal(shownProgress('L', fresh, T0 + 51_000), 0.5); // held
  const later = T0 + 70_000;
  assert.ok(shownProgress('L', fresh, later) > 0.5); // and moves on once it catches up
  close(shownProgress('L', fresh, later), progressAt(fresh, later));
});

test('the store is per letter, clamped to 0..1, and only goes up', () => {
  forgetShownProgress();
  assert.equal(lastShownProgress('A'), 0);
  rememberShownProgress('A', 0.4);
  rememberShownProgress('A', 0.2);
  rememberShownProgress('B', 7);
  assert.equal(lastShownProgress('A'), 0.4);
  assert.equal(lastShownProgress('B'), 1);
});
