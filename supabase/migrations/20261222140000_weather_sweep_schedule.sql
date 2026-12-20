-- Step 9 (PR 3 of 3): run the weather-sweep Edge Function every 15 minutes.
--
-- NOTHING CHANGES UNTIL THE OWNER SETS IT UP AND FLIPS THE SWITCH. Every 15
-- minutes pg_cron runs public.weather_sweep_request(). That function makes
-- no HTTP call at all unless BOTH of these hold:
--   * public.weather_config.enabled is true (it is false; the owner flips it
--     by hand, see docs/step9-runbook.md), and
--   * all three Vault secrets exist (the owner creates them in the
--     Dashboard): weather_sweep_url, weather_sweep_anon_key and
--     weather_sweep_secret.
-- Otherwise it returns at once. So this migration alone never calls the
-- Edge Function, and the Edge Function is the only thing that calls
-- Open-Meteo.
--
-- The request: POST <weather_sweep_url> with
--   Authorization: Bearer <weather_sweep_anon_key>   (the legacy anon JWT: the
--     function keeps JWT verification on, so the gateway needs a JWT here)
--   x-weather-sweep-secret: <weather_sweep_secret>   (must equal the function
--     secret WEATHER_SWEEP_SECRET; checked in constant time by the function)
--   Content-Type: application/json, body {"source": "pg_cron"}.
--
-- SECRETS: only their NAMES appear here. Values live in Vault (read at call
-- time) and in the function's own secrets. Nothing here writes a secret to
-- a table or a log: the cron job's command is just the function call, and
-- an error is reported by its SQLSTATE only. (pg_net itself holds a queued
-- request, headers included, in net.http_request_queue until its worker
-- sends it, normally within a second; only the postgres role can read it.)
--
-- LOCK ORDER: this touches no message or message_flight_state rows (the
-- Edge Function's database calls follow 20261222130000's rules).
--
-- EXISTING LETTERS: nothing changes.

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Queue one call to the weather-sweep Edge Function, or do nothing. Returns
-- the pg_net request id, or null when nothing was sent. Never raises.
create or replace function public.weather_sweep_request()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_url text;
  v_key text;
  v_secret text;
begin
  select c.enabled into v_enabled from public.weather_config c;
  if v_enabled is not true then
    return null;                                   -- weather is off: no call
  end if;

  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'weather_sweep_url';
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'weather_sweep_anon_key';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'weather_sweep_secret';
  if coalesce(v_url, '') = '' or coalesce(v_key, '') = '' or coalesce(v_secret, '') = '' then
    return null;                                   -- not set up yet: no call
  end if;

  return net.http_post(
    url := v_url,
    body := jsonb_build_object('source', 'pg_cron'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_key,
      'x-weather-sweep-secret', v_secret,
      'Content-Type', 'application/json'),
    timeout_milliseconds := 10000
  );
exception when others then
  -- The SQLSTATE only: the message could quote the URL or a header.
  raise warning 'weather_sweep_request: request not queued (SQLSTATE %)', sqlstate;
  return null;
end $$;

alter function public.weather_sweep_request() owner to postgres;
-- Only pg_cron (running as postgres, the owner) calls it.
revoke all on function public.weather_sweep_request() from public, anon, authenticated, service_role;

-- Every 15 minutes. Safe to re-run: an existing 'weather-sweep' job is
-- removed first, so there is always exactly one.
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'weather-sweep';
select cron.schedule('weather-sweep', '*/15 * * * *', 'select public.weather_sweep_request();');
