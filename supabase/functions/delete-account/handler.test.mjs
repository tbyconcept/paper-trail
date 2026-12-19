// Run: npm run test:delete-account  (node's built-in test runner, Node 22.18+;
// no packages). Node strips the types from the .ts module it imports.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleDeleteAccount } from './handler.ts';

const URL_ = 'https://example.supabase.co/functions/v1/delete-account';
const ME = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

function deps({
  token = 'good-token',
  userId = ME,
  deleteFails = false,
  lookupThrows = false,
} = {}) {
  const calls = { lookups: [], deleted: [] };
  return {
    calls,
    deps: {
      userIdForToken: async (t) => {
        calls.lookups.push(t);
        if (lookupThrows) throw new Error('auth server down: secret-detail');
        return t === token ? userId : null;
      },
      deleteUser: async (id) => {
        if (deleteFails) throw new Error('db exploded with service key sk_live_123');
        calls.deleted.push(id);
      },
    },
  };
}
const post = (headers = {}, body) =>
  new Request(URL_, {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (res) => JSON.parse(await res.text());

test('signed-in POST deletes the caller and answers {ok:true}', async () => {
  const { deps: d, calls } = deps();
  const res = await handleDeleteAccount(post({ Authorization: 'Bearer good-token' }), d);
  assert.equal(res.status, 200);
  assert.deepEqual(await json(res), { ok: true });
  assert.deepEqual(calls.deleted, [ME]);
});

test('the user comes from the token, never the body', async () => {
  const { deps: d, calls } = deps();
  const res = await handleDeleteAccount(
    post(
      { Authorization: 'Bearer good-token', 'Content-Type': 'application/json' },
      { user_id: OTHER, userId: OTHER, id: OTHER },
    ),
    d,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(calls.deleted, [ME]);
});

test('no token, a malformed header, or a bad token: not_signed_in, nothing deleted', async () => {
  for (const headers of [
    {},
    { Authorization: 'good-token' },
    { Authorization: 'Basic abc' },
    { Authorization: 'Bearer anon-key' },
  ]) {
    const { deps: d, calls } = deps();
    const res = await handleDeleteAccount(post(headers), d);
    assert.equal(res.status, 401, JSON.stringify(headers));
    assert.deepEqual(await json(res), { ok: false, error: 'not_signed_in' });
    assert.deepEqual(calls.deleted, []);
  }
});

test('token lookup failing is treated as not signed in, with no raw error', async () => {
  const { deps: d, calls } = deps({ lookupThrows: true });
  const res = await handleDeleteAccount(post({ Authorization: 'Bearer good-token' }), d);
  const text = await res.text();
  assert.equal(res.status, 401);
  assert.equal(text, JSON.stringify({ ok: false, error: 'not_signed_in' }));
  assert.deepEqual(calls.deleted, []);
});

test('delete failing: friendly code, no raw error or key', async () => {
  const { deps: d } = deps({ deleteFails: true });
  const res = await handleDeleteAccount(post({ Authorization: 'Bearer good-token' }), d);
  const text = await res.text();
  assert.equal(res.status, 500);
  assert.equal(text, JSON.stringify({ ok: false, error: 'delete_failed' }));
  assert.ok(!text.includes('sk_') && !text.includes('exploded') && !text.includes(ME));
});

test('missing environment: not_configured', async () => {
  const res = await handleDeleteAccount(post({ Authorization: 'Bearer good-token' }), null);
  assert.equal(res.status, 500);
  assert.deepEqual(await json(res), { ok: false, error: 'not_configured' });
});

test('only POST: GET/DELETE/PUT refused, nothing deleted', async () => {
  for (const method of ['GET', 'DELETE', 'PUT', 'PATCH']) {
    const { deps: d, calls } = deps();
    const res = await handleDeleteAccount(
      new Request(URL_, { method, headers: { Authorization: 'Bearer good-token' } }),
      d,
    );
    assert.equal(res.status, 405, method);
    assert.deepEqual(await json(res), { ok: false, error: 'method_not_allowed' });
    assert.deepEqual(calls.deleted, []);
    assert.deepEqual(calls.lookups, []);
  }
});

test('CORS: preflight answered, headers on every answer', async () => {
  const { deps: d, calls } = deps();
  const pre = await handleDeleteAccount(new Request(URL_, { method: 'OPTIONS' }), d);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /POST/);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /authorization/);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /apikey/);
  assert.deepEqual(calls.deleted, []);
  const res = await handleDeleteAccount(post({ Authorization: 'Bearer good-token' }), d);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(res.headers.get('Content-Type'), 'application/json');
});
