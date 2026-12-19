// Web check: Compose's handwriting canvas always draws the current paper
// and ink, in every order of switching between Type and Handwrite (D6).
//
// Regression test for: Lined chosen in Type mode, then Handwrite showed
// plain paper. The canvas measured its size once, at mount, while the
// screen was still short (iPhone keyboard going down), and drew the rules
// only across that stale size. Here the "keyboard" is a short window that
// grows right after Handwrite opens.
//
// Run (Playwright must be installed; it is not a project dependency):
//   npx expo export -p web --output-dir dist
//   node scripts/web-check-compose-paper.js dist [screenshot-dir]
//
// Supabase is mocked (no network, no live project). Exits 1 on a failure.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(process.argv[2] || 'dist');
const shotDir = process.argv[3];
const ME = 'aaaaaaaa-0000-0000-0000-000000000001';
const MAYA = 'bbbbbbbb-0000-0000-0000-000000000002';
const PAPER = [226, 213, 184]; // PAPER_COLORS.plain / lined

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : detail}`);
};

// A static server for the exported app (expo-router's static routes).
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
    if (p.startsWith('/compose/')) candidates.push('/compose/[contactId].html');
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

async function open(browser, base, { width = 375, height = 812, dsf = 1 } = {}) {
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
          onboarding_completed_at: new Date().toISOString(),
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
          city_changed_at: new Date(Date.now() - 20 * 864e5).toISOString(),
        },
      ]);
    if (t.endsWith('/rest/v1/contacts'))
      return rows([{ contact_user_id: MAYA, status: 'accepted' }]);
    if (t.endsWith('/rest/v1/profiles'))
      return rows([{ id: MAYA, handle: 'maya', display_name: 'Maya Chen' }]);
    if (t.endsWith('/rpc/get_send_options'))
      return json(route, [
        {
          express_available: false,
          dev_time_scale_available: false,
          paid_cosmetics_available: false,
        },
      ]);
    if (t.includes('/rest/v1/')) return rows([]);
    return json(route, null);
  });
  await page.goto(`${base}/compose/${MAYA}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  return { ctx, page, errors };
}

const barButton = (page, caption) =>
  page.getByRole('button', { name: new RegExp(`^${caption}: `) });
const barLabel = (page, caption) => barButton(page, caption).getAttribute('aria-label');
async function choose(page, caption, option) {
  await barButton(page, caption).click();
  await page.getByRole('dialog').getByRole('radio', { name: option }).click();
  await page.waitForTimeout(400);
}
async function draw(page) {
  const c = await page.locator('canvas').first().boundingBox();
  for (let line = 0; line < 2; line++) {
    await page.mouse.move(c.x + 30, c.y + 60 + line * 50);
    await page.mouse.down();
    for (let i = 0; i <= 30; i++) {
      await page.mouse.move(
        c.x + 30 + i * 6,
        c.y + 60 + line * 50 - 12 * Math.abs(Math.sin(i / 3)),
      );
    }
    await page.mouse.up();
  }
  await page.waitForTimeout(300);
}

// The drawing canvas as pixels: how many rules (rows clearly off the paper
// color across much of the width), where the last one is, and the ink's
// tone (mean color of the dark pixels).
async function canvasStats(page) {
  const box = await page.locator('canvas').first().boundingBox();
  const png = (await page.screenshot({ clip: box })).toString('base64');
  return page.evaluate(
    async ([data, paper]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const { data: d, width: w, height: h } = g.getImageData(0, 0, img.width, img.height);
      const at = (x, y) => [d[(y * w + x) * 4], d[(y * w + x) * 4 + 1], d[(y * w + x) * 4 + 2]];
      const ruleish = (p) =>
        Math.abs(p[0] - paper[0]) + Math.abs(p[1] - paper[1]) + Math.abs(p[2] - paper[2]) > 30 &&
        p[0] + p[1] + p[2] > 400;
      const rules = [];
      let dark = 0;
      const sum = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        let n = 0;
        for (let x = 0; x < w; x++) {
          const p = at(x, y);
          if (ruleish(p)) n++;
          if (p[0] + p[1] + p[2] < 330) {
            dark++;
            sum[0] += p[0];
            sum[1] += p[1];
            sum[2] += p[2];
          }
        }
        if (n > w * 0.35 && !(rules.length && y - rules[rules.length - 1] <= 2)) rules.push(y);
        else if (n > w * 0.35) rules[rules.length - 1] = y;
      }
      const [r, , b] = dark ? sum.map((s) => s / dark) : [0, 0, 0];
      const tone = !dark
        ? 'none'
        : b - r > 40
          ? 'indigo'
          : b - r > 15
            ? 'black'
            : Math.abs(b - r) <= 12
              ? 'graphite'
              : 'other';
      return {
        height: h,
        rules: rules.length,
        lastRule: rules.length ? rules[rules.length - 1] : -1,
        dark,
        tone,
      };
    },
    [png, PAPER],
  );
}
const ruledToBottom = (s) => s.rules >= Math.floor(s.height / 36) - 1 && s.lastRule > s.height - 60;

(async () => {
  const server = await serve();
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    // 1. Lined + Indigo chosen in Type; Handwrite opens while the screen is
    //    short (keyboard going down), then the screen grows.
    {
      const { ctx, page, errors } = await open(browser, base, { height: 420 });
      await choose(page, 'Paper', 'Lined');
      await choose(page, 'Ink', 'Indigo');
      await page.getByText('Handwrite', { exact: true }).click();
      await page.waitForTimeout(1500);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.waitForTimeout(800);
      let s = await canvasStats(page);
      check('Type->Handwrite: bar says Lined', (await barLabel(page, 'Paper')) === 'Paper: Lined');
      check('Type->Handwrite: canvas ruled to the bottom', ruledToBottom(s), JSON.stringify(s));
      await draw(page);
      s = await canvasStats(page);
      check(
        'Type->Handwrite: strokes in Indigo',
        s.dark > 30 && s.tone === 'indigo',
        JSON.stringify(s),
      );
      await choose(page, 'Ink', 'Ink black');
      s = await canvasStats(page);
      check(
        'ink change: strokes kept, now Ink black',
        s.dark > 30 && s.tone === 'black',
        JSON.stringify(s),
      );
      await choose(page, 'Paper', 'Plain');
      s = await canvasStats(page);
      check(
        'paper to Plain: no rules, strokes kept',
        s.rules === 0 && s.dark > 30,
        JSON.stringify(s),
      );
      await choose(page, 'Paper', 'Lined');
      s = await canvasStats(page);
      check(
        'paper back to Lined: ruled, strokes kept',
        ruledToBottom(s) && s.dark > 30,
        JSON.stringify(s),
      );
      // Pencil, then Type and back.
      await choose(page, 'Pen', 'Pencil');
      s = await canvasStats(page);
      check('Pencil: Ink reads Graphite', (await barLabel(page, 'Ink')) === 'Ink: Graphite');
      check(
        'Pencil: strokes kept, in graphite',
        s.dark > 30 && s.tone === 'graphite',
        JSON.stringify(s),
      );
      await page.getByText('Type', { exact: true }).click();
      await page.waitForTimeout(500);
      check(
        'Pencil->Type: no Pen; Ink black; Lined',
        (await barButton(page, 'Pen').count()) === 0 &&
          (await barLabel(page, 'Ink')) === 'Ink: Ink black' &&
          (await barLabel(page, 'Paper')) === 'Paper: Lined',
      );
      await page.getByText('Handwrite', { exact: true }).click();
      await page.waitForTimeout(1500);
      check(
        'Type->Handwrite again: Pencil, Graphite, Lined',
        (await barLabel(page, 'Pen')) === 'Pen: Pencil' &&
          (await barLabel(page, 'Ink')) === 'Ink: Graphite' &&
          (await barLabel(page, 'Paper')) === 'Paper: Lined',
      );
      await draw(page);
      s = await canvasStats(page);
      check(
        'Type->Handwrite again: ruled, draws in graphite',
        ruledToBottom(s) && s.tone === 'graphite',
        JSON.stringify(s),
      );
      check('no page errors', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    // 2. The reverse: chosen in Handwrite, then Type.
    {
      const { ctx, page } = await open(browser, base);
      await page.getByText('Handwrite', { exact: true }).click();
      await page.waitForTimeout(1500);
      await choose(page, 'Paper', 'Lined');
      await choose(page, 'Ink', 'Indigo');
      await page.getByText('Type', { exact: true }).click();
      await page.waitForTimeout(500);
      const input = page.getByPlaceholder('Write your message…');
      await input.fill('Hello\nthere');
      check(
        'Handwrite->Type: typed text in Indigo',
        (await input.evaluate((e) => getComputedStyle(e).color)) === 'rgb(46, 58, 135)',
      );
      const rules = await page.evaluate(
        () =>
          [...document.querySelectorAll('div')].filter(
            (d) =>
              getComputedStyle(d).backgroundColor === 'rgb(169, 182, 192)' &&
              d.getBoundingClientRect().height <= 1.5,
          ).length,
      );
      check('Handwrite->Type: typed paper ruled', rules > 5, String(rules));
      await ctx.close();
    }
    // 3. Optional screenshot: Handwrite after choosing Lined in Type.
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true });
      const { ctx, page } = await open(browser, base, { height: 420, dsf: 2 });
      await choose(page, 'Paper', 'Lined');
      await page.getByText('Handwrite', { exact: true }).click();
      await page.waitForTimeout(1500);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.waitForTimeout(800);
      await draw(page);
      await page.screenshot({ path: path.join(shotDir, 'handwrite-after-lined-in-type-375.png') });
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
