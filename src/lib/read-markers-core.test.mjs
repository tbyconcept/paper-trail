// Run: npm run test:read-markers  (node's built-in test runner, Node 22.18+; no packages).
// Plain JS so the app's typecheck skips it; Node strips the types from the
// .ts module it imports.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveReadState, withRead } from './read-markers-core.ts';

const sorted = (ids) => [...ids].sort();

test('first launch (no store): every landed received plane becomes read, and is stored', () => {
  const state = resolveReadState(null, ['a', 'b', 'c']);
  assert.deepEqual(sorted(state.ids), ['a', 'b', 'c']);
  assert.deepEqual(sorted(state.toStore ?? []), ['a', 'b', 'c']);
});

test('first launch with nothing landed yet: an empty baseline is still stored', () => {
  const state = resolveReadState(null, []);
  assert.equal(state.ids.size, 0);
  assert.deepEqual(state.toStore, []);
});

test('existing empty store: no baseline, so landed planes stay unread', () => {
  const state = resolveReadState('[]', ['a', 'b']);
  assert.equal(state.ids.size, 0);
  assert.equal(state.toStore, null);
});

test('existing store with entries: used as is, nothing rewritten', () => {
  const state = resolveReadState(JSON.stringify(['a']), ['a', 'b']);
  assert.deepEqual(sorted(state.ids), ['a']);
  assert.equal(state.toStore, null);
  assert.equal(state.ids.has('b'), false, 'b is unread');
});

test('a plane that lands after the baseline counts as new', () => {
  const first = resolveReadState(null, ['old1', 'old2']);
  const later = resolveReadState(JSON.stringify(first.toStore), ['old1', 'old2', 'new1']);
  assert.equal(later.ids.has('old1'), true);
  assert.equal(later.ids.has('new1'), false);
  assert.equal(later.toStore, null);
});

test('an unreadable store is treated like no store (baseline again)', () => {
  for (const raw of ['not json', '{"a":1}']) {
    const state = resolveReadState(raw, ['a']);
    assert.deepEqual(sorted(state.ids), ['a']);
    assert.deepEqual(state.toStore, ['a']);
  }
});

test('withRead adds an id once', () => {
  assert.deepEqual(withRead('["a"]', 'b'), ['a', 'b']);
  assert.equal(withRead('["a","b"]', 'b'), null);
  assert.deepEqual(withRead(null, 'a'), ['a']);
});
