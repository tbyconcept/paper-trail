// Web check: Tracking's flight log and map markers come from the server's
// get_flight_log rows -- story moments the plane has already passed -- and
// nothing ahead of the plane is shown (step 9, PR 1).
//
// Three letters: a Standard letter 45% of the way (2 of 4 moments reached),
// a landed Standard letter (whole story), and an Express letter whose third
// moment is reached a few seconds after the screen opens (5 s polling).
//
// Run (Playwright must be installed; it is not a project dependency):
//   npx expo export -p web --output-dir dist
//   node scripts/web-check-flight-log.js dist [screenshot-dir]
//
// Supabase is mocked (no network, no live project): the mock answers
// get_flight_log the way the server does, with only the moments reached by
// now. Exits 1 on a failure.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(process.argv[2] || 'dist');
const shotDir = process.argv[3];
const ME = 'aaaaaaaa-0000-0000-0000-000000000001';
const MAYA = 'bbbbbbbb-0000-0000-0000-000000000002';
const DAY = 864e5;

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : detail}`);
};

// The words src/lib/flight-story.ts shows for these (type, variant) pairs.
const LINE = {
  'tree:1': 'Grazed a tree line on the way up',
  'tree:2': 'Skimmed the treetops on the climb',
  'bird:1': 'Startled a flock of birds',
  'bird:2': 'Flew alongside a curious gull for a while',
  'bird:3': 'Swerved around a pair of swallows',
  'thermal:1': 'Caught a warm updraft',
  'thermal:2': 'Rode a column of warm air',
  'thermal:3': 'Lifted on a rising thermal',
  'wind:2': 'Buffeted by a gusty crosswind',
  'rain:1': 'Flew through a passing shower',
};

// The letters, relative to when the page opens. plan = the server's story.
function letters(t0) {
  return {
    standard: {
      id: '11111111-0000-0000-0000-000000000001',
      mode: 'standard',
      departed: t0 - 3.6 * DAY,
      duration: 8 * DAY,
      landed: false,
      plan: [
        ['tree', 0.12, 2],
        ['bird', 0.33, 1],
        ['thermal', 0.58, 3],
        ['bird', 0.8, 2],
      ],
    },
    landed: {
      id: '11111111-0000-0000-0000-000000000002',
      mode: 'standard',
      departed: t0 - 3 * DAY,
      duration: 2 * DAY,
      landed: true,
      plan: [
        ['tree', 0.1, 1],
        ['thermal', 0.35, 2],
        ['bird', 0.55, 3],
        ['thermal', 0.83, 1],
      ],
    },
    express: {
      id: '11111111-0000-0000-0000-000000000003',
      mode: 'express',
      departed: t0 - 36_000,
      duration: 60_000,
      landed: false,
      plan: [
        ['bird', 0.2, 3],
        ['wind', 0.45, 2],
        ['rain', 0.72, 1],
      ],
    },
  };
}

const iso = (ms) => new Date(ms).toISOString();

function messageRow(l) {
  return {
    id: l.id,
    sender_id: ME,
    recipient_id: MAYA,
    content_type: 'typed',
    content_text: 'Wish you were here.',
    content_strokes: null,
    pen_style: null,
    ink_color: 'black',
    paper_style: 'plain',
    fold: 'dart',
    departed_at: iso(l.departed),
    duration_ms: l.duration,
    landed_at: l.landed ? iso(l.departed + l.duration + 30_000) : null,
    status: l.landed ? 'landed' : 'in_flight',
    delivery_mode: l.mode,
    dev_time_scale: null,
    created_at: iso(l.departed),
    progress_anchor: 0,
    progress_anchor_at: null,
  };
}

// What get_flight_log returns now: departed, the moments reached, landed.
function logRows(l, now) {
  const progress = l.landed ? 1 : Math.min(1, (now - l.departed) / l.duration);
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
  l.plan.forEach(([type, at, variant], i) => {
    if (at <= progress) {
      rows.push({
        id: `${l.id}-${i + 1}`,
        event_type: type,
        progress_at_trigger: at,
        occurred_at: iso(l.departed + at * l.duration),
        detail: { variant },
        is_real_weather: false,
      });
    }
  });
  if (l.landed) {
    rows.push({
      id: `${l.id}-l`,
      event_type: 'landed',
      progress_at_trigger: 1,
      occurred_at: iso(l.departed + l.duration + 30_000),
      detail: null,
      is_real_weather: false,
    });
  }
  return rows;
}

function serve() {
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

async function open(browser, base, which, { width = 375, height = 812, dsf = 1 } = {}) {
  const t0 = Date.now();
  const all = letters(t0);
  const letter = all[which];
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
  const calls = { log: 0, land: 0 };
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
      if (letter.landed === false && Date.now() >= letter.departed + letter.duration)
        letter.landed = true;
      return rows([messageRow(letter)]);
    }
    if (t.endsWith('/rpc/get_flight_log')) {
      calls.log++;
      const body = route.request().postDataJSON() || {};
      if (body.p_message_id !== letter.id) return json(route, []);
      return json(route, logRows(letter, Date.now()));
    }
    if (t.endsWith('/rpc/land_message')) {
      calls.land++;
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
  await page.waitForTimeout(800);
  return { ctx, page, errors, calls, letter };
}

// The flight log's lines, without their times ("12:00:00 — Departed").
async function logLines(page) {
  const texts = await page.locator('text=/ — /').allInnerTexts();
  return texts.map((s) => s.split(' — ').slice(1).join(' — ').trim());
}
const legendLabel = (page) =>
  page.locator('[aria-label^="Legend:"]').first().getAttribute('aria-label');
const statusLine = (page) =>
  page.locator('text=/Arrives in|Landing now|Landed$/').first().innerText();

(async () => {
  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();

  // 1. Standard, 45% of the way: departed + the 2 moments reached, no more.
  {
    const { ctx, page, errors, calls } = await open(browser, base, 'standard');
    const lines = await logLines(page);
    check(
      'standard in flight: log = departed + the 2 moments reached',
      JSON.stringify(lines) === JSON.stringify(['Departed', LINE['tree:2'], LINE['bird:1']]),
      JSON.stringify(lines),
    );
    check(
      'standard in flight: nothing ahead of the plane in the log',
      !lines.includes(LINE['thermal:3']) && !lines.includes(LINE['bird:2']),
    );
    const legend = await legendLabel(page);
    check(
      'standard in flight: legend lists only reached kinds',
      legend ===
        'Legend: dotted line, route. Red line, distance flown. Trees, Birds mark moments along the way.',
      legend,
    );
    check('standard in flight: log read from get_flight_log', calls.log >= 1, `${calls.log}`);
    check(
      'standard in flight: arrival text',
      /Arrives in about 4 days/.test(await statusLine(page)),
      await statusLine(page),
    );
    check('standard in flight: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // 2. Landed: the whole story, then Landed.
  {
    const { ctx, page, errors } = await open(browser, base, 'landed');
    await page.getByText('Flight', { exact: true }).click();
    await page.waitForTimeout(800);
    const lines = await logLines(page);
    check(
      'landed: log = departed, the whole story, landed',
      JSON.stringify(lines) ===
        JSON.stringify([
          'Departed',
          LINE['tree:1'],
          LINE['thermal:2'],
          LINE['bird:3'],
          LINE['thermal:1'],
          'Landed',
        ]),
      JSON.stringify(lines),
    );
    const legend = await legendLabel(page);
    check(
      'landed: legend lists the kinds on this flight',
      legend ===
        'Legend: dotted line, route. Red line, distance flown. Trees, Birds, Updraft mark moments along the way.',
      legend,
    );
    check('landed: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // 3. Express at 60%: 2 moments; the third (at 72%) appears by polling.
  {
    const { ctx, page, errors, letter } = await open(browser, base, 'express');
    const first = await logLines(page);
    check(
      'express: log = departed + 2 moments at first',
      JSON.stringify(first) === JSON.stringify(['Departed', LINE['bird:3'], LINE['wind:2']]),
      JSON.stringify(first),
    );
    const due = letter.departed + 0.72 * letter.duration;
    await page.waitForTimeout(Math.max(0, due - Date.now()) + 6500);
    const later = await logLines(page);
    check(
      'express: the third moment shows once reached (5 s polling)',
      JSON.stringify(later) ===
        JSON.stringify(['Departed', LINE['bird:3'], LINE['wind:2'], LINE['rain:1']]),
      JSON.stringify(later),
    );
    const legend = await legendLabel(page);
    check(
      'express: legend gains Rain',
      legend ===
        'Legend: dotted line, route. Red line, distance flown. Birds, Crosswind, Rain mark moments along the way.',
      legend,
    );
    check('express: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // Screenshots: each state at 320 / 375 / 390 wide.
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    for (const width of [320, 375, 390]) {
      for (const which of ['standard', 'landed', 'express']) {
        const { ctx, page } = await open(browser, base, which, { width, height: 844, dsf: 2 });
        if (which === 'landed') {
          await page.getByText('Flight', { exact: true }).click();
          await page.waitForTimeout(800);
        }
        await page.screenshot({ path: path.join(shotDir, `tracking-${which}-${width}.png`) });
        await ctx.close();
      }
    }
  }

  await browser.close();
  server.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
