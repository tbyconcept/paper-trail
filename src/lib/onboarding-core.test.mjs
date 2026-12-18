// Run: npm run test:onboarding  (node's built-in test runner, Node 22.18+; no packages).
// Plain JS so the app's typecheck skips it; Node strips the types from the
// .ts module it imports.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  friendlyAuthError,
  handleProblemText,
  isProfileComplete,
  normalizeHandleInput,
  resumeStep,
  validateHandle,
} from './onboarding-core.ts';

test('normalizeHandleInput: drops a leading @ and spaces, lowercases, keeps other characters', () => {
  assert.equal(normalizeHandleInput('  @Maya_Chen '), 'maya_chen');
  assert.equal(normalizeHandleInput('@@ann'), 'ann');
  assert.equal(normalizeHandleInput('jo-o'), 'jo-o');
  assert.equal(normalizeHandleInput(''), '');
});

test('validateHandle: lowercase letters, numbers and underscores, 3 to 20 long', () => {
  assert.deepEqual(validateHandle('ann'), { ok: true });
  assert.deepEqual(validateHandle('paper_plane_2026'), { ok: true });
  assert.deepEqual(validateHandle('a'.repeat(20)), { ok: true });
  assert.deepEqual(validateHandle(''), { ok: false, reason: 'empty' });
  assert.deepEqual(validateHandle('ab'), { ok: false, reason: 'too_short' });
  assert.deepEqual(validateHandle('a'.repeat(21)), { ok: false, reason: 'too_long' });
  assert.deepEqual(validateHandle('jo-o'), { ok: false, reason: 'invalid_chars' });
  assert.deepEqual(validateHandle('Ann'), { ok: false, reason: 'invalid_chars' });
  assert.deepEqual(validateHandle('an n'), { ok: false, reason: 'invalid_chars' });
  // Bad characters are reported before length, so "j-" says what to fix.
  assert.deepEqual(validateHandle('j-'), { ok: false, reason: 'invalid_chars' });
});

test('handleProblemText: one short line per reason', () => {
  for (const reason of ['empty', 'invalid_chars', 'too_short', 'too_long']) {
    assert.ok(handleProblemText(reason).length > 0);
  }
  assert.equal(handleProblemText('too_short'), 'At least 3 characters.');
  // Names the character to fix (the rule itself is shown under the field).
  assert.equal(handleProblemText('invalid_chars', 'ann-x'), '“-” can’t be used in a handle.');
  assert.equal(handleProblemText('invalid_chars', 'ann x'), 'Spaces can’t be used in a handle.');
  assert.equal(handleProblemText('invalid_chars', 'ann.é'), '“.” can’t be used in a handle.');
});

test('resumeStep: first unfinished step; the practice plane is never required', () => {
  assert.equal(resumeStep(null), 'profile');
  assert.equal(resumeStep({ handle: null, displayName: null, hasHomeCity: false }), 'profile');
  assert.equal(resumeStep({ handle: 'ann', displayName: null, hasHomeCity: true }), 'profile');
  assert.equal(resumeStep({ handle: 'ann', displayName: '  ', hasHomeCity: true }), 'profile');
  assert.equal(resumeStep({ handle: null, displayName: 'Ann', hasHomeCity: true }), 'profile');
  assert.equal(resumeStep({ handle: 'ann', displayName: 'Ann', hasHomeCity: false }), 'city');
  assert.equal(resumeStep({ handle: 'ann', displayName: 'Ann', hasHomeCity: true }), 'done');
});

test('isProfileComplete matches resumeStep', () => {
  assert.equal(isProfileComplete(null), false);
  assert.equal(isProfileComplete({ handle: 'ann', displayName: 'Ann', hasHomeCity: false }), false);
  assert.equal(isProfileComplete({ handle: 'ann', displayName: 'Ann', hasHomeCity: true }), true);
});

test('friendlyAuthError: never the raw message', () => {
  const raw = { status: 400, message: 'Token has expired or is invalid' };
  assert.equal(friendlyAuthError('verify', raw), 'That code didn’t work. Check it, or tap Resend code.');
  assert.equal(
    friendlyAuthError('send_code', { status: 400, message: 'Invalid phone number format (E.164 required)' }),
    'We couldn’t send a code to that number. Check it and try again.',
  );
  assert.equal(
    friendlyAuthError('send_code', { status: 429, message: 'For security purposes...' }),
    'Too many tries. Wait a minute, then try again.',
  );
  assert.equal(
    friendlyAuthError('verify', { code: 'over_sms_send_rate_limit' }),
    'Too many tries. Wait a minute, then try again.',
  );
  assert.equal(
    friendlyAuthError('verify', { message: 'TypeError: Network request failed' }),
    'We couldn’t reach Paper Trail. Check your connection and try again.',
  );
  assert.equal(friendlyAuthError('verify', undefined), 'That code didn’t work. Check it, or tap Resend code.');
});
