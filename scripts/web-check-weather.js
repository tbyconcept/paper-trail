// Web check: real weather in Tracking (step 9, PR 2).
//
//   - a Standard letter the server slowed shows the weather lines ("Strong
//     headwinds, about 45 min slower"), the "Real weather" badge, the
//     headwind / rain marks in the legend and "· slowed by weather" on the
//     arrival line; a letter without weather shows none of these;
//   - DEV-ONLY(weather) "Simulate headwind" shows only in a dev build, only
//     for a dev tester, only on their own in-flight Standard letter;
//   - pressing it re-times the letter (the mock does what dev_apply_weather
//     does) and the plane, sampled by pixel (the tip of the red "flown"
//     trail), never moves back: once with the delay read at once, and once
//     read 5 s late, where the fresh timing alone would put the plane back.
//     The card's map is resized when the log gains a line, so the tip is
//     turned into progress along the route (arc length, from the route's
//     shape in flight-canvas-impl.tsx at the canvas's size at that moment).
//
// Run (Playwright must be installed; it is not a project dependency):
//   npx expo export -p web --output-dir dist
//   npx expo export -p web --dev --output-dir dist-dev
//   node scripts/web-check-weather.js dist dist-dev [screenshot-dir]
//
// Supabase is mocked (no network, no live project). Exits 1 on a failure.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');

const prodRoot = path.resolve(process.argv[2] || 'dist');
const devRoot = path.resolve(process.argv[3] || 'dist-dev');
const shotDir = process.argv[4];
const ME = 'aaaaaaaa-0000-0000-0000-000000000001';
const MAYA = 'bbbbbbbb-0000-0000-0000-000000000002';
const HOUR = 36e5;
const DAY = 864e5;

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : detail}`);
};
const iso = (ms) => new Date(ms).toISOString();

// The server's maths (flight_progress_at / flight_add_delay_internal).
function progressAt(l, t) {
  const arrival = l.departed + l.duration;
  if (t >= arrival) return 1;
  if (t <= l.anchorAt) {
    const span = l.anchorAt - l.departed;
    return span <= 0 ? 0 : (l.anchor * Math.max(0, t - l.departed)) / span;
  }
  return l.anchor + ((1 - l.anchor) * (t - l.anchorAt)) / (arrival - l.anchorAt);
}
// Delay letter l by addMs at time `at` (re-anchor, then stretch); returns the
// progress where it happened. Capped at 15% of the promised duration.
function addDelay(l, at, addMs) {
  const add = Math.max(0, Math.min(addMs, Math.floor(0.15 * l.base) - l.delay));
  const p = progressAt(l, at);
  if (add > 0) {
    l.anchor = p;
    l.anchorAt = at;
    l.duration += add;
    l.delay += add;
  }
  return { p, add };
}

function newLetter(id, { mode = 'standard', base, departed, sender = ME }) {
  return {
    id,
    mode,
    base,
    departed,
    sender,
    duration: base,
    anchor: 0,
    anchorAt: departed,
    delay: 0,
    landed: false,
    events: [],
  };
}

function letters(t0) {
  // Standard, 30 h promised, 10 h in; slowed twice by the server.
  const weather = newLetter('22222222-0000-0000-0000-000000000001', {
    base: 30 * HOUR,
    departed: t0 - 10 * HOUR,
  });
  weather.events.push({
    type: 'tree',
    at: 0.1,
    variant: 2,
    real: false,
    when: weather.departed + 3 * HOUR,
  });
  let d = addDelay(weather, weather.departed + 4 * HOUR, 45 * 60e3);
  weather.events.push({
    type: 'wind',
    at: d.p,
    real: true,
    severity: 'strong',
    min: 45,
    when: weather.departed + 4 * HOUR,
  });
  d = addDelay(weather, weather.departed + 7 * HOUR, 10 * 60e3);
  weather.events.push({
    type: 'rain',
    at: d.p,
    real: true,
    severity: 'light',
    min: 10,
    when: weather.departed + 7 * HOUR,
  });
  return {
    weather,
    plain: newLetter('22222222-0000-0000-0000-000000000002', {
      base: 30 * HOUR,
      departed: t0 - 10 * HOUR,
    }),
    // 2 minutes, half way: moves fast enough to see, and the 15% cap is 18 s.
    dev: newLetter('22222222-0000-0000-0000-000000000003', {
      base: 120_000,
      departed: t0 - 60_000,
    }),
    devLate: newLetter('22222222-0000-0000-0000-000000000004', {
      base: 120_000,
      departed: t0 - 60_000,
    }),
    received: newLetter('22222222-0000-0000-0000-000000000005', {
      base: 120_000,
      departed: t0 - 60_000,
      sender: MAYA,
    }),
    express: newLetter('22222222-0000-0000-0000-000000000006', {
      mode: 'express',
      base: 120_000,
      departed: t0 - 60_000,
    }),
  };
}

function messageRow(l) {
  return {
    id: l.id,
    sender_id: l.sender,
    recipient_id: l.sender === ME ? MAYA : ME,
    content_type: 'typed',
    content_text: 'Wish you were here.',
    content_strokes: null,
    pen_style: null,
    ink_color: 'black',
    paper_style: 'plain',
    fold: 'dart',
    departed_at: iso(l.departed),
    duration_ms: l.duration,
    landed_at: l.landed ? iso(l.departed + l.duration) : null,
    status: l.landed ? 'landed' : 'in_flight',
    delivery_mode: l.mode,
    dev_time_scale: null,
    created_at: iso(l.departed),
    progress_anchor: l.anchor,
    progress_anchor_at: l.anchor ? iso(l.anchorAt) : null,
  };
}

function logRows(l) {
  const rows = [
    {
      id: `${l.id}-d`,
      event_type: 'departed',
      progress_at_trigger: 0,
      occurred_at: iso(l.departed),
      detail: null,
      is_real_weather: false,
    },
  ];
  l.events.forEach((e, i) =>
    rows.push({
      id: `${l.id}-${i}`,
      event_type: e.type,
      progress_at_trigger: e.at,
      occurred_at: iso(e.when),
      detail: e.real ? { severity: e.severity, delay_min: e.min } : { variant: e.variant },
      is_real_weather: e.real,
    }),
  );
  return rows;
}

function serve(root) {
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.wasm': 'application/wasm',
    '.ttf': 'font/ttf',
    '.png': 'image/png',
    '.json': 'application/json',
  };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    const candidates = [p, `${p}.html`, path.join(p, 'index.html')];
    if (p.startsWith('/tracking/')) candidates.push('/tracking/[messageId].html');
    for (const c of candidates) {
      const f = path.join(root, c);
      if (f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, {
          'content-type': types[path.extname(f)] || 'application/octet-stream',
        });
        return fs.createReadStream(f).pipe(res);
      }
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

function jwt(sub) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
}

// lateMs: the mock re-times the letter as if dev_apply_weather had run that
// long before the app reads it back.
async function open(
  browser,
  base,
  which,
  { width = 375, height = 844, dsf = 1, devTester = false, lateMs = 0 } = {},
) {
  const t0 = Date.now();
  const letter = letters(t0)[which];
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dsf });
  await ctx.addInitScript(
    ([key, val]) => localStorage.setItem(key, val),
    [
      'sb-placeholder-auth-token',
      JSON.stringify({
        access_token: jwt(ME),
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'r',
        user: {
          id: ME,
          aud: 'authenticated',
          role: 'authenticated',
          phone: '15550000001',
          app_metadata: {},
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
      }),
    ],
  );
  const page = await ctx.newPage();
  const errors = [];
  const calls = { devApply: [], reads: [] };
  page.on('pageerror', (e) => errors.push(e.message));
  const json = (route, v) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
  await page.route('**/placeholder.supabase.co/**', (route) => {
    const t = new URL(route.request().url()).pathname;
    const one = (route.request().headers()['accept'] || '').includes('vnd.pgrst.object');
    const rows = (r) => json(route, one ? (r[0] ?? null) : r);
    if (t.includes('/auth/v1/')) return json(route, { id: ME });
    if (t.endsWith('/rest/v1/users'))
      return rows([
        {
          id: ME,
          handle: 'ann',
          display_name: 'Ann',
          location_visibility: 'hidden',
          onboarding_completed_at: iso(t0 - DAY),
        },
      ]);
    if (t.endsWith('/rest/v1/user_locations'))
      return rows([
        {
          city_geoname_id: 6167865,
          city_name: 'Toronto',
          region_name: 'Ontario',
          country_name: 'Canada',
          country_code: 'CA',
          city_changed_at: iso(t0 - 20 * DAY),
        },
      ]);
    if (t.endsWith('/rest/v1/contacts'))
      return rows([{ contact_user_id: MAYA, status: 'accepted' }]);
    if (t.endsWith('/rest/v1/profiles'))
      return rows([{ id: MAYA, handle: 'maya', display_name: 'Maya Chen' }]);
    if (t.endsWith('/rest/v1/visible_messages')) {
      if (!letter.landed && Date.now() >= letter.departed + letter.duration) letter.landed = true;
      calls.reads.push({ at: Date.now(), duration: letter.duration });
      return rows([messageRow(letter)]);
    }
    if (t.endsWith('/rpc/get_flight_log')) return json(route, logRows(letter));
    if (t.endsWith('/rpc/get_send_options'))
      return json(route, [{ express_available: devTester, dev_time_scale_available: devTester }]);
    if (t.endsWith('/rpc/dev_apply_weather')) {
      const body = route.request().postDataJSON() || {};
      calls.devApply.push(body);
      if (!devTester || letter.sender !== ME)
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'DEV_ONLY: not allowed' }),
        });
      if (letter.mode !== 'standard' || letter.landed) return json(route, 0);
      const at = Date.now() - lateMs;
      const { p, add } = addDelay(letter, at, body.p_delay_min * 60e3);
      if (add > 0)
        letter.events.push({
          type: 'wind',
          at: p,
          real: true,
          severity: 'strong',
          min: Math.max(1, Math.round(add / 60e3)),
          when: at,
        });
      return json(route, add);
    }
    if (t.endsWith('/rpc/land_message')) {
      if (Date.now() < letter.departed + letter.duration)
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'NOT_YET_LANDED' }),
        });
      letter.landed = true;
      return json(route, messageRow(letter));
    }
    if (t.endsWith('/rpc/get_flight_view'))
      return json(route, [
        {
          counterpart_role: 'recipient',
          visibility: 'hidden',
          place_label: null,
          heading: 'east',
          distance_miles: null,
          distance_precision: null,
        },
      ]);
    if (t.includes('/rest/v1/')) return rows([]);
    return json(route, null);
  });
  await page.goto(`${base}/tracking/${letter.id}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  return { ctx, page, errors, calls, letter };
}

async function logLines(page) {
  const texts = await page.locator('text=/ — /').allInnerTexts();
  return texts.map((s) => s.split(' — ').slice(1).join(' — ').trim());
}
const statusLine = (page) =>
  page.locator('text=/Arrives in|Landing now|Landed$/').first().innerText();
const legendLabel = (page) =>
  page.locator('[aria-label^="Legend:"]').first().getAttribute('aria-label');
const badge = (page) => page.locator('[aria-label^="Real weather"]');
const simulate = (page) => page.getByRole('button', { name: /simulate a strong headwind/i });

// The route in flight-canvas-impl.tsx (buildGeometry): a cubic from
// (0.08w, h-12) via (0.32w, 0.15h), (0.64w, 0.05h) to (0.92w, 0.32h). Its x
// only grows, so a trail tip's x gives the curve parameter; the progress is
// the arc length up to there over the whole length.
function routeProgressAtX(xTip, w, h) {
  const P = [
    [0.08 * w, h - 12],
    [0.32 * w, 0.15 * h],
    [0.64 * w, 0.05 * h],
    [0.92 * w, 0.32 * h],
  ];
  const at = (u) => {
    const a = (1 - u) ** 3,
      b = 3 * (1 - u) ** 2 * u,
      c = 3 * (1 - u) * u * u,
      d = u ** 3;
    return [
      a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0],
      a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1],
    ];
  };
  const N = 4000;
  let len = 0,
    lenAtTip = null,
    prev = at(0);
  for (let i = 1; i <= N; i++) {
    const q = at(i / N);
    len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
    if (lenAtTip === null && q[0] >= xTip) lenAtTip = len;
    prev = q;
  }
  return (lenAtTip ?? len) / len;
}

// The furthest-right pixel of a color, left of xLimit (device px).
function furthestX(png, [R, G, B], xLimit = png.width) {
  let maxX = -1;
  for (let y = 0; y < png.height; y++) {
    for (let x = Math.min(png.width, xLimit) - 1; x > maxX; x--) {
      const i = (y * png.width + x) * 4;
      if (
        Math.abs(png.data[i] - R) < 28 &&
        Math.abs(png.data[i + 1] - G) < 28 &&
        Math.abs(png.data[i + 2] - B) < 28
      ) {
        maxX = x;
        break;
      }
    }
  }
  return maxX;
}

// Where the plane is: its nose (the furthest ink pixel, left of where the
// end marker would be; the recipient's location is hidden in these letters,
// so there is no end marker) and the tip of the red "flown" trail, both as
// progress along the route at the canvas's current size.
async function trailTip(page) {
  const canvas = page.locator('canvas').first();
  const box = await canvas.boundingBox();
  const png = PNG.sync.read(await canvas.screenshot());
  const scale = png.width / box.width;
  const trailX = furthestX(png, [181, 67, 46]) / scale; // postalRed #B5432E
  const noseX = furthestX(png, [44, 58, 74], Math.floor(0.86 * png.width)) / scale; // ink #2C3A4A
  return {
    h: box.height,
    p: routeProgressAtX(noseX, box.width, box.height),
    trail: routeProgressAtX(trailX, box.width, box.height),
  };
}
async function sampleTrail(page, ms, every = 150) {
  const out = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    out.push({ at: Date.now(), ...(await trailTip(page)) });
    await page.waitForTimeout(every);
  }
  return out;
}
// The largest step back in progress between two samples.
const maxBackStep = (samples) =>
  samples.reduce((worst, s, i) => (i === 0 ? 0 : Math.max(worst, samples[i - 1].p - s.p)), 0);

(async () => {
  const prod = await serve(prodRoot);
  const dev = await serve(devRoot);
  const prodBase = `http://localhost:${prod.address().port}`;
  const devBase = `http://localhost:${dev.address().port}`;
  const browser = await chromium.launch();

  // 1. A slowed letter: weather lines, badge, legend, "slowed by weather".
  {
    const { ctx, page, errors } = await open(browser, prodBase, 'weather', { devTester: true });
    const lines = await logLines(page);
    check(
      'weather: log shows the real-weather lines in order',
      JSON.stringify(lines) ===
        JSON.stringify([
          'Departed',
          'Skimmed the treetops on the climb',
          'Strong headwinds, about 45 min slower',
          'Light rain, about 10 min slower',
        ]),
      JSON.stringify(lines),
    );
    check('weather: no line names a place', !lines.some((l) => /Toronto|New York|Ontario/.test(l)));
    check('weather: "Real weather" badge with a label', (await badge(page).count()) === 1);
    const status = await statusLine(page);
    check(
      'weather: arrival line says "slowed by weather"',
      / · slowed by weather$/.test(status),
      status,
    );
    const legend = await legendLabel(page);
    check(
      'weather: legend lists headwinds and rain',
      legend ===
        'Legend: dotted line, route. Red line, distance flown. Trees, Headwinds, Rain mark moments along the way.',
      legend,
    );
    check(
      'weather: no dev button in a production build (even for a dev tester)',
      (await simulate(page).count()) === 0,
    );
    check('weather: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // 2. Not slowed: none of it.
  {
    const { ctx, page, errors } = await open(browser, prodBase, 'plain');
    check('plain: no badge', (await badge(page).count()) === 0);
    const status = await statusLine(page);
    check('plain: no "slowed by weather"', !/slowed/.test(status), status);
    check('plain: no weather line', !(await logLines(page)).some((l) => /slower/.test(l)));
    check('plain: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // 3. The dev button: only dev build + dev tester + own in-flight Standard.
  for (const [which, devTester, want, name] of [
    ['dev', true, 1, 'dev build, dev tester, own Standard letter: shown'],
    ['dev', false, 0, 'dev build, not a dev tester: hidden'],
    ['received', true, 0, 'dev build, a letter you received: hidden'],
    ['express', true, 0, 'dev build, Express: hidden'],
  ]) {
    const { ctx, page } = await open(browser, devBase, which, { devTester });
    check(`dev button: ${name}`, (await simulate(page).count()) === want);
    if (want) {
      const h = (await simulate(page).boundingBox()).height;
      check('dev button: at least 44 pt tall', h >= 44, `${h}`);
    }
    await ctx.close();
  }

  // 4. Pressing it: re-timed at once, and read 5 s late. The plane (trail
  //    tip) is sampled every ~150 ms before and after; it must never go back.
  for (const [which, lateMs] of [
    ['dev', 0],
    ['devLate', 5000],
  ]) {
    const label = lateMs ? 'simulate (read 5 s late)' : 'simulate';
    const { ctx, page, errors, calls, letter } = await open(browser, devBase, which, {
      devTester: true,
      width: 390,
      dsf: 2,
      lateMs,
    });
    const durationBefore = letter.duration;
    const before = await sampleTrail(page, 2500);
    const clickAt = Date.now();
    const shownAtClick = progressAt({ ...letter }, clickAt);
    await simulate(page).click();
    const after = await sampleTrail(page, 6000);
    const all = [...before, ...after];
    check(
      `${label}: dev_apply_weather called with 30 min strong wind`,
      calls.devApply.length === 1 &&
        calls.devApply[0].p_delay_min === 30 &&
        calls.devApply[0].p_condition === 'wind' &&
        calls.devApply[0].p_severity === 'strong',
      JSON.stringify(calls.devApply),
    );
    check(
      `${label}: the letter was re-timed (capped at 15% = 18 s)`,
      letter.duration - durationBefore === 18_000,
      `${letter.duration - durationBefore}`,
    );
    check(
      `${label}: the app re-read the letter after the press`,
      calls.reads.some((r) => r.at > clickAt && r.duration === letter.duration),
    );
    if (lateMs) {
      // Without the clamp the fresh timing would draw the plane behind
      // where it already was when the app read it.
      const freshAtClick = progressAt(letter, clickAt);
      check(
        `${label}: the fresh timing alone would move the plane back`,
        freshAtClick < shownAtClick - 0.005,
        `${freshAtClick.toFixed(4)} vs ${shownAtClick.toFixed(4)}`,
      );
    }
    // One device pixel along the route is about 0.0015 of it here: allow
    // that much measuring noise, nothing more.
    const back = maxBackStep(all);
    check(
      `${label}: the plane never moves back (worst step back ${back.toFixed(4)} of the route over ${all.length} samples)`,
      back <= 0.002,
      JSON.stringify(all.map((s) => +s.p.toFixed(4))),
    );
    check(
      `${label}: and it keeps flying`,
      after[after.length - 1].p > before[0].p + 0.02,
      `${before[0].p} -> ${after[after.length - 1].p}`,
    );
    const lines = await logLines(page);
    check(
      `${label}: a weather line appeared`,
      lines.some((l) => /^Strong headwinds, about 1 min slower$/.test(l)),
      JSON.stringify(lines),
    );
    check(
      `${label}: badge and "slowed by weather" appeared`,
      (await badge(page).count()) === 1 && /slowed by weather/.test(await statusLine(page)),
    );
    check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
    const trailBack = all.reduce(
      (w, s, i) => (i === 0 ? 0 : Math.max(w, all[i - 1].trail - s.trail)),
      0,
    );
    check(
      `${label}: the red trail never shrinks either (worst ${trailBack.toFixed(4)})`,
      trailBack <= 0.002,
      JSON.stringify(all.map((s) => +s.trail.toFixed(4))),
    );
    console.log(
      `  ${label}: plane nose, progress along the route (canvas height), ~150 ms apart; | = press:`,
    );
    console.log(
      `    ${before.map((s) => `${s.p.toFixed(3)}(${Math.round(s.h)})`).join(' ')} | ${after.map((s) => `${s.p.toFixed(3)}(${Math.round(s.h)})`).join(' ')}`,
    );
    await ctx.close();
  }

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    for (const width of [320, 375, 390]) {
      {
        const { ctx, page } = await open(browser, prodBase, 'weather', { width, dsf: 2 });
        await page.screenshot({ path: path.join(shotDir, `weather-log-${width}.png`) });
        await ctx.close();
      }
      {
        const { ctx, page } = await open(browser, devBase, 'dev', {
          width,
          dsf: 2,
          devTester: true,
        });
        await page.screenshot({ path: path.join(shotDir, `weather-dev-button-${width}.png`) });
        await simulate(page).click();
        await page.waitForTimeout(1500);
        await page.screenshot({ path: path.join(shotDir, `weather-dev-after-${width}.png`) });
        await ctx.close();
      }
    }
  }

  await browser.close();
  prod.close();
  dev.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
