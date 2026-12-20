// weather-sweep: the request handling and the sweep itself, kept free of
// Deno and Supabase imports so it can be unit tested with node --test
// (handler.test.mjs) against a fake database and a fake fetch. index.ts
// wires it to Deno.serve, the service-role client and the real fetch.
//
// What one call does:
// 1. Checks the x-weather-sweep-secret header against WEATHER_SWEEP_SECRET
//    in constant time (both are hashed with SHA-256, then the digests are
//    compared byte by byte without stopping early).
// 2. Repeats, up to MAX_ROUNDS times or until nothing is due:
//    claim (weather_claim_due) -> group the claims by grid point -> fetch the
//    forecast for up to CHUNK points per request -> weather_apply_batch.
// 3. Any fetch, parse or missing-value failure, or a failed apply, sends the
//    letters involved to weather_defer (check again later, with backoff).
//    Nothing throws past a batch: a failure only defers that batch.
//
// The answer is counts only ({ok, claimed, applied, deferred, rounds}):
// never a letter id, a place, a key or a raw error. Nothing is logged.
//
// Weather is OFF until weather_config.enabled is set: while it is off,
// weather_claim_due returns nothing and a call does nothing.

export type RpcResult = { data: unknown; error: unknown };
export type WeatherSweepDeps = {
  // Calls a database function as service_role.
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  fetch: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
};
export type WeatherSweepConfig = {
  secret: string | undefined; // WEATHER_SWEEP_SECRET
  openMeteoBase: string | undefined; // OPEN_METEO_BASE (default https://api.open-meteo.com)
  openMeteoApiKey?: string | undefined; // OPEN_METEO_API_KEY (optional, commercial plan)
};

export const CLAIM_LIMIT = 100;
export const CHUNK = 50;
export const MAX_ROUNDS = 10;
export const FETCH_TIMEOUT_MS = 10_000;
export const DEFAULT_OPEN_METEO_BASE = 'https://api.open-meteo.com';

type Claim = { message_id: string; lat: number; lon: number; forecast_at: string };
type Point = { lat: number; lon: number; forecastAtSec: number; ids: string[] };
type Result = {
  message_id: string;
  wind_mph: number;
  wind_from_deg: number;
  precip_mm: number;
  weather_code: number;
};
type Counts = { claimed: number; applied: number; deferred: number; rounds: number };

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// Constant time in the length and content of both: the digests are always
// 32 bytes and every byte is compared.
export async function secretMatches(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function finite(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function isClaim(x: unknown): x is Claim {
  const c = x as Claim;
  return (
    !!c &&
    typeof c.message_id === 'string' &&
    finite(c.lat) &&
    finite(c.lon) &&
    typeof c.forecast_at === 'string' &&
    Number.isFinite(Date.parse(c.forecast_at))
  );
}

// Claims at the same grid point and hour share one forecast.
export function groupClaims(claims: Claim[]): Point[] {
  const byKey = new Map<string, Point>();
  for (const c of claims) {
    const forecastAtSec = Math.floor(Date.parse(c.forecast_at) / 1000);
    const key = `${c.lat},${c.lon},${Math.round(forecastAtSec / 3600)}`;
    const p = byKey.get(key);
    if (p) p.ids.push(c.message_id);
    else byKey.set(key, { lat: c.lat, lon: c.lon, forecastAtSec, ids: [c.message_id] });
  }
  return [...byKey.values()];
}

export function forecastUrl(base: string, points: Point[], apiKey?: string): string {
  const u = new URL('/v1/forecast', base);
  u.searchParams.set('latitude', points.map((p) => p.lat).join(','));
  u.searchParams.set('longitude', points.map((p) => p.lon).join(','));
  u.searchParams.set('hourly', 'wind_speed_10m,wind_direction_10m,precipitation,weather_code');
  u.searchParams.set('wind_speed_unit', 'mph');
  u.searchParams.set('forecast_days', '2');
  u.searchParams.set('timeformat', 'unixtime');
  if (apiKey) u.searchParams.set('apikey', apiKey);
  return u.toString();
}

// The forecast hour nearest the claim's time, or null if anything is missing.
export function readPoint(
  forecast: unknown,
  forecastAtSec: number,
): Omit<Result, 'message_id'> | null {
  const h = (forecast as { hourly?: Record<string, unknown> } | null)?.hourly;
  if (!h || !Array.isArray(h.time) || h.time.length === 0) return null;
  let best = -1;
  let bestGap = Infinity;
  h.time.forEach((t, i) => {
    if (finite(t) && Math.abs(t - forecastAtSec) < bestGap) {
      bestGap = Math.abs(t - forecastAtSec);
      best = i;
    }
  });
  // More than 90 minutes from any forecast hour: not the forecast we asked for.
  if (best < 0 || bestGap > 5400) return null;
  const pick = (name: string) => (Array.isArray(h[name]) ? (h[name] as unknown[])[best] : null);
  const wind = pick('wind_speed_10m');
  const dir = pick('wind_direction_10m');
  const precip = pick('precipitation');
  const code = pick('weather_code');
  if (!finite(wind) || !finite(dir) || !finite(precip) || !finite(code)) return null;
  return { wind_mph: wind, wind_from_deg: dir, precip_mm: precip, weather_code: Math.round(code) };
}

async function fetchJson(deps: WeatherSweepDeps, url: string): Promise<unknown> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await deps.fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error('forecast http ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function defer(deps: WeatherSweepDeps, ids: string[], counts: Counts) {
  if (ids.length === 0) return;
  counts.deferred += ids.length;
  try {
    await deps.rpc('weather_defer', { p_message_ids: ids });
  } catch {
    // Not deferred: their claims expire in 10 minutes and they are retried.
  }
}

// One batch of up to CHUNK points: fetch, read, apply. Never throws.
async function runChunk(
  deps: WeatherSweepDeps,
  config: WeatherSweepConfig,
  points: Point[],
  counts: Counts,
) {
  const allIds = points.flatMap((p) => p.ids);
  let forecasts: unknown[];
  try {
    const body = await fetchJson(
      deps,
      forecastUrl(config.openMeteoBase || DEFAULT_OPEN_METEO_BASE, points, config.openMeteoApiKey),
    );
    // One point answers with an object, several with an array, in order.
    forecasts = Array.isArray(body) ? body : [body];
    if (forecasts.length !== points.length) throw new Error('forecast count');
  } catch {
    await defer(deps, allIds, counts);
    return;
  }
  const results: Result[] = [];
  const missing: string[] = [];
  points.forEach((p, i) => {
    let v: Omit<Result, 'message_id'> | null = null;
    try {
      v = readPoint(forecasts[i], p.forecastAtSec);
    } catch {
      v = null;
    }
    if (v) for (const id of p.ids) results.push({ message_id: id, ...v });
    else missing.push(...p.ids);
  });
  await defer(deps, missing, counts);
  if (results.length === 0) return;
  try {
    const { data, error } = await deps.rpc('weather_apply_batch', { p_results: results });
    if (error) throw new Error('apply failed');
    counts.applied += finite(data) ? data : 0;
  } catch {
    await defer(
      deps,
      results.map((r) => r.message_id),
      counts,
    );
  }
}

export async function runSweep(deps: WeatherSweepDeps, config: WeatherSweepConfig) {
  const counts: Counts = { claimed: 0, applied: 0, deferred: 0, rounds: 0 };
  let ok = true;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let claims: Claim[];
    try {
      const { data, error } = await deps.rpc('weather_claim_due', { p_limit: CLAIM_LIMIT });
      if (error) throw new Error('claim failed');
      claims = (Array.isArray(data) ? data : []).filter(isClaim);
    } catch {
      ok = false;
      break;
    }
    if (claims.length === 0) break;
    counts.rounds++;
    counts.claimed += claims.length;
    const points = groupClaims(claims);
    for (let i = 0; i < points.length; i += CHUNK) {
      try {
        await runChunk(deps, config, points.slice(i, i + CHUNK), counts);
      } catch {
        // runChunk doesn't throw; this is a last guard so one batch can
        // never stop the others.
      }
    }
    if (claims.length < CLAIM_LIMIT) break;
  }
  return { ok, ...counts };
}

// deps is null when the function's environment is missing its URL or key.
export async function handleWeatherSweep(
  req: Request,
  deps: WeatherSweepDeps | null,
  config: WeatherSweepConfig,
): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'method_not_allowed' });
  if (!config.secret) return reply(500, { ok: false, error: 'not_configured' });
  const given = req.headers.get('x-weather-sweep-secret') ?? '';
  if (!(await secretMatches(given, config.secret))) {
    return reply(401, { ok: false, error: 'unauthorized' });
  }
  if (!deps) return reply(500, { ok: false, error: 'not_configured' });
  try {
    const result = await runSweep(deps, config);
    return reply(result.ok ? 200 : 500, result.ok ? result : { ...result, error: 'claim_failed' });
  } catch {
    return reply(500, { ok: false, error: 'sweep_failed' });
  }
}
