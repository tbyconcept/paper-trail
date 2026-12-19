// Run: npm run test:settings  (node's built-in test runner, Node 22.18+; no packages).
// Plain JS so the app's typecheck skips it; Node strips the types from the
// .ts module it imports.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  displayNameProblem,
  friendlySettingsError,
  personLabel,
  planesLeftText,
  planesSentText,
  planesToday,
  serverDayKey,
} from './settings-core.ts';

test('serverDayKey is the UTC calendar day', () => {
  assert.equal(serverDayKey(new Date('2026-12-19T23:30:00-05:00')), '2026-12-20');
  assert.equal(serverDayKey(new Date('2026-12-19T00:00:00Z')), '2026-12-19');
});

test('planesToday picks today’s row only', () => {
  const rows = [
    { date: '2026-12-18', free_sends_used: 3, free_sends_cap: 3 },
    { date: '2026-12-19', free_sends_used: 1, free_sends_cap: 3 },
  ];
  assert.deepEqual(planesToday(rows, '2026-12-19'), { used: 1, cap: 3, left: 2 });
  assert.deepEqual(planesToday(rows, '2026-12-20'), { used: 0, cap: 3, left: 3 });
  assert.deepEqual(planesToday([], '2026-12-19'), { used: 0, cap: 3, left: 3 });
});

test('planesToday clamps odd rows', () => {
  assert.deepEqual(planesToday([{ date: 'd', free_sends_used: 5, free_sends_cap: 3 }], 'd'), {
    used: 3,
    cap: 3,
    left: 0,
  });
  assert.deepEqual(planesToday([{ date: 'd', free_sends_used: -1, free_sends_cap: 3 }], 'd'), {
    used: 0,
    cap: 3,
    left: 3,
  });
});

test('planes text', () => {
  assert.equal(planesLeftText({ used: 1, cap: 3, left: 2 }), '2 of 3 left');
  assert.equal(planesLeftText({ used: 0, cap: 3, left: 3 }), '3 of 3 left');
  assert.equal(planesLeftText({ used: 3, cap: 3, left: 0 }), 'None left today');
  assert.equal(planesSentText({ used: 0, cap: 3, left: 3 }), 'No planes sent yet today');
  assert.equal(planesSentText({ used: 2, cap: 3, left: 1 }), '2 sent today');
});

test('displayNameProblem', () => {
  assert.equal(displayNameProblem('Ann'), null);
  assert.equal(displayNameProblem('   '), 'empty');
  assert.equal(displayNameProblem(''), 'empty');
  assert.equal(displayNameProblem('x'.repeat(50)), null);
  assert.equal(displayNameProblem(` ${'x'.repeat(50)} `), null);
  assert.equal(displayNameProblem('x'.repeat(51)), 'too_long');
});

test('personLabel falls back from name to handle', () => {
  assert.equal(personLabel({ displayName: 'Bob', handle: 'bob' }), 'Bob');
  assert.equal(personLabel({ displayName: '  ', handle: 'bob' }), '@bob');
  assert.equal(personLabel({ displayName: null, handle: null }), 'Someone');
});

test('friendlySettingsError never shows the raw message', () => {
  const raw = { message: 'permission denied for function unblock_contact' };
  assert.equal(
    friendlySettingsError('unblock', raw),
    'Couldn’t unblock them. Try again in a moment.',
  );
  assert.equal(
    friendlySettingsError('load_blocked', { message: 'TypeError: Failed to fetch' }),
    'We couldn’t reach Paper Trail. Check your connection and try again.',
  );
  assert.ok(!friendlySettingsError('save', raw).includes('permission'));
});
