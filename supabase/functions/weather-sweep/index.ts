// Supabase Edge Function: weather-sweep. Checks the weather ahead of the
// planes in flight and slows them down (see handler.ts and
// supabase/migrations/20261222130000_real_weather.sql).
//
// NOT DEPLOYED in PR 2, and nothing calls it yet: the schedule (pg_cron +
// pg_net + Vault) is PR 3. Weather also stays off until
// public.weather_config.enabled is set (docs/step9-runbook.md).
//
// Environment:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  built in; the key never leaves this function.
//   WEATHER_SWEEP_SECRET   function secret; the caller sends it as x-weather-sweep-secret.
//   OPEN_METEO_BASE        optional, default https://api.open-meteo.com
//   OPEN_METEO_API_KEY     optional (Open-Meteo commercial plan).
// Deploy (PR 3, by the owner): JWT verification ON (the default); the cron
// sends the project's anon key as the Bearer token plus the secret header.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1';

import { handleWeatherSweep, type WeatherSweepDeps } from './handler.ts';

function serviceDeps(): WeatherSweepDeps | null {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return null;
  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    rpc: async (fn, args) => {
      const { data, error } = await db.rpc(fn, args);
      return { data, error };
    },
    fetch: (url, init) => fetch(url, init),
  };
}

Deno.serve((req) =>
  handleWeatherSweep(req, serviceDeps(), {
    secret: Deno.env.get('WEATHER_SWEEP_SECRET'),
    openMeteoBase: Deno.env.get('OPEN_METEO_BASE'),
    openMeteoApiKey: Deno.env.get('OPEN_METEO_API_KEY'),
  }),
);
