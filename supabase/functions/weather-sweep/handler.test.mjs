// Run: npm run test:weather-sweep  (node's built-in test runner, Node 22.18+;
// no packages). A fake database and a fake fetch stand in for Supabase and
// Open-Meteo: nothing here touches the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CHUNK,
  CLAIM_LIMIT,
  forecastUrl,
  groupClaims,
  handleWeatherSweep,
  readPoint,
  secretMatches,
} from './handler.ts';

const SECRET = 'test-sweep-secret';
const CONFIG = { secret: SECRET, openMeteoBase: 'https://meteo.test' };
const T0 = Date.parse('2026-12-20T12:00:00Z') / 1000;
const iso = (sec) => new Date(sec * 1000).toISOString();

const claim = (n, lat = 41, lon = -76, at = T0 + 1800) => ({
  message_id: `m${n}`,
  lat,
  lon,
  forecast_at: iso(at),
});
// Hourly forecast with the given values at T0, T0+1h, ...
const forecast = ({ wind = 20, dir = 90, precip = 0, code = 3, hours = 48 } = {}) => ({
  hourly: {
    time: Array.from({ length: hours }, (_, i) => T0 + i * 3600),
    wind_speed_10m: Array(hours).fill(wind),
    wind_direction_10m: Array(hours).fill(dir),
    precipitation: Array(hours).fill(precip),
    weather_code: Array(hours).fill(code),
  },
});

// A fake database: hands out `rounds` of claims, records every call.
function fakeDb({ rounds = [], applyError = false, claimError = false, applyThrows = false } = {}) {
  const calls = [];
  let r = 0;
  return {
    calls,
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'weather_claim_due') {
        if (claimError) return { data: null, error: { message: 'boom' } };
        return { data: rounds[r++] ?? [], error: null };
      }
      if (fn === 'weather_apply_batch') {
        if (applyThrows) throw new Error('network down: secret-detail');
        if (applyError) return { data: null, error: { message: 'boom' } };
        return { data: args.p_results.length, error: null };
      }
      if (fn === 'weather_defer') return { data: null, error: null };
      throw new Error('unexpected rpc ' + fn);
    },
    of: (fn) => calls.filter((c) => c.fn === fn).map((c) => c.args),
  };
}
// A fake fetch: answers with respond(url, n) (an object, or a Response, or throws).
function fakeFetch(respond) {
  const urls = [];
  const f = async (url) => {
    urls.push(url);
    const body = await respond(url, urls.length);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200 });
  };
  f.urls = urls;
  return f;
}
const pointsIn = (url) => new URL(url).searchParams.get('latitude').split(',').length;
const post = (secret = SECRET, method = 'POST') =>
  new Request('https://x.supabase.co/functions/v1/weather-sweep', {
    method,
    headers: secret === null ? {} : { 'x-weather-sweep-secret': secret },
  });
const run = async (db, fetch, req = post(), config = CONFIG) => {
  const res = await handleWeatherSweep(req, { rpc: db.rpc, fetch }, config);
  return { status: res.status, body: JSON.parse(await res.text()) };
};
const deferredIds = (db) =>
  db
    .of('weather_defer')
    .flatMap((a) => a.p_message_ids)
    .sort();

// --- the secret ----------------------------------------------------------------------------
test('secretMatches: equal only for the same secret, any lengths', async () => {
  assert.equal(await secretMatches(SECRET, SECRET), true);
  assert.equal(await secretMatches(SECRET + 'x', SECRET), false);
  assert.equal(await secretMatches('', SECRET), false);
  assert.equal(await secretMatches('a'.repeat(10000), SECRET), false);
});

test('wrong or missing secret: 401 and nothing touched', async () => {
  for (const s of ['nope', '', null, SECRET.toUpperCase()]) {
    const db = fakeDb({ rounds: [[claim(1)]] });
    const fetch = fakeFetch(() => forecast());
    const { status, body } = await run(db, fetch, post(s));
    assert.equal(status, 401);
    assert.deepEqual(body, { ok: false, error: 'unauthorized' });
    assert.equal(db.calls.length, 0);
    assert.equal(fetch.urls.length, 0);
  }
});

test('the secret counts only in its own header (not as Bearer, not in the URL or body)', async () => {
  const db = fakeDb({ rounds: [[claim(1)]] });
  const fetch = fakeFetch(() => forecast());
  for (const req of [
    new Request('https://x.supabase.co/functions/v1/weather-sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}` },
    }),
    new Request(`https://x.supabase.co/functions/v1/weather-sweep?secret=${SECRET}`, {
      method: 'POST',
      body: JSON.stringify({ 'x-weather-sweep-secret': SECRET }),
    }),
  ]) {
    const { status } = await run(db, fetch, req);
    assert.equal(status, 401);
  }
  assert.equal(db.calls.length, 0);
  assert.equal(fetch.urls.length, 0);
});

test('no secret configured: 500 not_configured, even with an empty header', async () => {
  const db = fakeDb();
  const { status, body } = await run(
    db,
    fakeFetch(() => forecast()),
    post(''),
    { ...CONFIG, secret: '' },
  );
  assert.equal(status, 500);
  assert.equal(body.error, 'not_configured');
  assert.equal(db.calls.length, 0);
});

test('GET is refused', async () => {
  const db = fakeDb();
  const { status } = await run(
    db,
    fakeFetch(() => forecast()),
    post(SECRET, 'GET'),
  );
  assert.equal(status, 405);
  assert.equal(db.calls.length, 0);
});

test('no database client: 500 not_configured', async () => {
  const res = await handleWeatherSweep(post(), null, CONFIG);
  assert.equal(res.status, 500);
});

// --- claim -> fetch -> apply ----------------------------------------------------------------
test('nothing due (or weather off): one claim call, no fetch', async () => {
  const db = fakeDb();
  const fetch = fakeFetch(() => forecast());
  const { status, body } = await run(db, fetch);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, claimed: 0, applied: 0, deferred: 0, rounds: 0 });
  assert.deepEqual(db.of('weather_claim_due'), [{ p_limit: CLAIM_LIMIT }]);
  assert.equal(fetch.urls.length, 0);
});

test('claims are fetched and applied with the nearest forecast hour', async () => {
  const db = fakeDb({ rounds: [[claim(1, 41, -76, T0 + 2 * 3600 + 600)]] });
  const f = forecast();
  f.hourly.wind_speed_10m[2] = 33; // the hour nearest T0 + 2h10m
  f.hourly.wind_direction_10m[2] = 270;
  f.hourly.precipitation[2] = 1.2;
  f.hourly.weather_code[2] = 61;
  const fetch = fakeFetch(() => f);
  const { status, body } = await run(db, fetch);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, claimed: 1, applied: 1, deferred: 0, rounds: 1 });
  assert.deepEqual(db.of('weather_apply_batch'), [
    {
      p_results: [
        { message_id: 'm1', wind_mph: 33, wind_from_deg: 270, precip_mm: 1.2, weather_code: 61 },
      ],
    },
  ]);
  const u = new URL(fetch.urls[0]);
  assert.equal(u.origin + u.pathname, 'https://meteo.test/v1/forecast');
  assert.equal(u.searchParams.get('latitude'), '41');
  assert.equal(u.searchParams.get('longitude'), '-76');
  assert.equal(u.searchParams.get('wind_speed_unit'), 'mph');
  assert.equal(u.searchParams.get('timeformat'), 'unixtime');
  assert.equal(
    u.searchParams.get('hourly'),
    'wind_speed_10m,wind_direction_10m,precipitation,weather_code',
  );
  assert.equal(u.searchParams.get('apikey'), null);
});

test('letters at the same point and hour share one forecast', async () => {
  const db = fakeDb({ rounds: [[claim(1), claim(2), claim(3, 42.25, -75)]] });
  const fetch = fakeFetch((url) => [forecast({ wind: 10 }), forecast({ wind: 20 })]);
  const { body } = await run(db, fetch);
  assert.equal(pointsIn(fetch.urls[0]), 2);
  assert.equal(body.applied, 3);
  const winds = Object.fromEntries(
    db.of('weather_apply_batch')[0].p_results.map((r) => [r.message_id, r.wind_mph]),
  );
  assert.deepEqual(winds, { m1: 10, m2: 10, m3: 20 });
});

test(`batches of ${CHUNK} points per request, and more rounds while claims fill the limit`, async () => {
  const many = (from, n) =>
    Array.from({ length: n }, (_, i) => claim(from + i, 30 + (from + i) * 0.25, -80));
  const db = fakeDb({ rounds: [many(0, CLAIM_LIMIT), many(CLAIM_LIMIT, 7)] });
  const fetch = fakeFetch((url) => Array.from({ length: pointsIn(url) }, () => forecast()));
  const { body } = await run(db, fetch);
  assert.deepEqual(fetch.urls.map(pointsIn), [50, 50, 7]);
  assert.deepEqual(body, { ok: true, claimed: 107, applied: 107, deferred: 0, rounds: 2 });
  assert.equal(db.of('weather_claim_due').length, 2);
});

test('the optional API key and base come from config', async () => {
  const db = fakeDb({ rounds: [[claim(1)]] });
  const fetch = fakeFetch(() => forecast());
  await run(db, fetch, post(), {
    secret: SECRET,
    openMeteoBase: 'https://customer-api.open-meteo.test',
    openMeteoApiKey: 'k1',
  });
  const u = new URL(fetch.urls[0]);
  assert.equal(u.host, 'customer-api.open-meteo.test');
  assert.equal(u.searchParams.get('apikey'), 'k1');
});

test('no base configured: the public Open-Meteo API', async () => {
  const db = fakeDb({ rounds: [[claim(1)]] });
  const fetch = fakeFetch(() => forecast());
  await run(db, fetch, post(), { secret: SECRET, openMeteoBase: undefined });
  assert.equal(new URL(fetch.urls[0]).host, 'api.open-meteo.com');
});

// --- failures defer, never throw ---------------------------------------------------------------
const failures = {
  'fetch throws (network, timeout)': () => {
    throw new Error('ECONNRESET');
  },
  'HTTP 500': () => new Response('oops', { status: 500 }),
  'HTTP 429': () => new Response('{"error":true}', { status: 429 }),
  'not JSON': () => new Response('<html>', { status: 200 }),
  'wrong number of forecasts': () => [forecast()],
  'JSON null': () => null,
};
for (const [name, respond] of Object.entries(failures)) {
  test(`${name}: the batch is deferred, the call still answers 200`, async () => {
    const db = fakeDb({ rounds: [[claim(1), claim(2, 43, -77)]] });
    const { status, body } = await run(db, fakeFetch(respond));
    assert.equal(status, 200);
    assert.deepEqual(body, { ok: true, claimed: 2, applied: 0, deferred: 2, rounds: 1 });
    assert.deepEqual(deferredIds(db), ['m1', 'm2']);
    assert.equal(db.of('weather_apply_batch').length, 0);
  });
}

test('a point with missing values is deferred; the others are applied', async () => {
  const db = fakeDb({ rounds: [[claim(1), claim(2, 43, -77), claim(3, 44, -78)]] });
  const bad = forecast();
  bad.hourly.wind_speed_10m = bad.hourly.wind_speed_10m.map(() => null);
  const noHourly = { latitude: 44 };
  const fetch = fakeFetch(() => [forecast(), bad, noHourly]);
  const { body } = await run(db, fetch);
  assert.deepEqual(body, { ok: true, claimed: 3, applied: 1, deferred: 2, rounds: 1 });
  assert.deepEqual(deferredIds(db), ['m2', 'm3']);
  assert.deepEqual(
    db.of('weather_apply_batch')[0].p_results.map((r) => r.message_id),
    ['m1'],
  );
});

test('a forecast that does not cover the claim time is deferred', async () => {
  const db = fakeDb({ rounds: [[claim(1, 41, -76, T0 + 100 * 3600)]] });
  const { body } = await run(
    db,
    fakeFetch(() => forecast()),
  );
  assert.equal(body.deferred, 1);
  assert.equal(body.applied, 0);
});

test('apply returns an error: that batch is deferred', async () => {
  const db = fakeDb({ rounds: [[claim(1)]], applyError: true });
  const { status, body } = await run(
    db,
    fakeFetch(() => forecast()),
  );
  assert.equal(status, 200);
  assert.deepEqual(deferredIds(db), ['m1']);
  assert.equal(body.applied, 0);
});

test('apply throws: deferred, nothing leaks into the answer', async () => {
  const db = fakeDb({ rounds: [[claim(1)]], applyThrows: true });
  const res = await handleWeatherSweep(
    post(),
    { rpc: db.rpc, fetch: fakeFetch(() => forecast()) },
    CONFIG,
  );
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!text.includes('secret-detail'));
  assert.ok(!text.includes('m1'));
  assert.deepEqual(deferredIds(db), ['m1']);
});

test('one failed batch does not stop the next', async () => {
  const many = Array.from({ length: 60 }, (_, i) => claim(i, 30 + i * 0.25, -80));
  const db = fakeDb({ rounds: [many] });
  const fetch = fakeFetch((url, n) => {
    if (n === 1) throw new Error('timeout');
    return Array.from({ length: pointsIn(url) }, () => forecast());
  });
  const { body } = await run(db, fetch);
  assert.deepEqual(body, { ok: true, claimed: 60, applied: 10, deferred: 50, rounds: 1 });
});

test('defer itself failing still never throws', async () => {
  const db = fakeDb({ rounds: [[claim(1)]] });
  const rpc = async (fn, args) => {
    if (fn === 'weather_defer') throw new Error('db down');
    return db.rpc(fn, args);
  };
  const res = await handleWeatherSweep(
    post(),
    {
      rpc,
      fetch: fakeFetch(() => {
        throw new Error('x');
      }),
    },
    CONFIG,
  );
  assert.equal(res.status, 200);
});

test('claim fails: 500 with counts only, no fetch', async () => {
  const db = fakeDb({ claimError: true });
  const fetch = fakeFetch(() => forecast());
  const { status, body } = await run(db, fetch);
  assert.equal(status, 500);
  assert.equal(body.error, 'claim_failed');
  assert.equal(fetch.urls.length, 0);
});

test('malformed claim rows are ignored', async () => {
  const db = fakeDb({ rounds: [[claim(1), { message_id: 'x', lat: 'a' }, null]] });
  const { body } = await run(
    db,
    fakeFetch(() => forecast()),
  );
  assert.equal(body.claimed, 1);
  assert.equal(body.applied, 1);
});

// --- pieces ----------------------------------------------------------------------------------------
test('readPoint picks the nearest hour and rounds the weather code', () => {
  const f = forecast();
  f.hourly.weather_code[5] = 95.2;
  f.hourly.wind_speed_10m[5] = 7;
  assert.deepEqual(readPoint(f, T0 + 5 * 3600 - 1000), {
    wind_mph: 7,
    wind_from_deg: 90,
    precip_mm: 0,
    weather_code: 95,
  });
  assert.equal(readPoint({}, T0), null);
  assert.equal(readPoint(null, T0), null);
});

test('groupClaims keys on point and hour', () => {
  const g = groupClaims([claim(1), claim(2), claim(3, 41, -76, T0 + 5 * 3600)]);
  assert.deepEqual(
    g.map((p) => p.ids),
    [['m1', 'm2'], ['m3']],
  );
});

test('forecastUrl lists every point in order', () => {
  const u = new URL(
    forecastUrl('https://a.test', [
      { lat: 1, lon: 2 },
      { lat: 3.25, lon: -4.5 },
    ]),
  );
  assert.equal(u.searchParams.get('latitude'), '1,3.25');
  assert.equal(u.searchParams.get('longitude'), '2,-4.5');
  assert.equal(u.searchParams.get('forecast_days'), '2');
});
