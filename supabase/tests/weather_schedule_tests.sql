-- Step 9 (PR 3) weather-sweep schedule tests. Run with supabase/tests/run.sh.
-- stub.sql stands in for pg_cron (cron.job, schedule, unschedule), pg_net
-- (net.http_post records requests in net.test_requests instead of sending
-- them) and Vault (vault.decrypted_secrets). The secret values below are
-- test-only placeholders.
\set QUIET on
create schema tst;
create table tst.results (n serial, name text, got text, expected text);
create function tst.run(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into r;
  exception when others then r := 'ERROR: ' || sqlerrm;
  end;
  reset role;
  return coalesce(r, '<null>');
end $f$;
create function tst.check(p_name text, p_got text, p_expected text) returns void language sql as $f$
  insert into tst.results (name, got, expected) values (p_name, p_got, p_expected);
$f$;
create function tst.requests() returns text language sql as $f$ select count(*)::text from net.test_requests $f$;
create function tst.kick() returns text language sql as $f$ select coalesce(public.weather_sweep_request()::text, 'no call') $f$;
create function tst.set_secret(p_name text, p_value text) returns void language sql as $f$
  delete from vault.secrets where name = p_name;
  insert into vault.secrets (name, secret) select p_name, p_value where p_value is not null;
$f$;
create function tst.all_secrets() returns void language sql as $f$
  select tst.set_secret('weather_sweep_url', 'https://test-project.example/functions/v1/weather-sweep');
  select tst.set_secret('weather_sweep_anon_key', 'TEST-ANON-JWT-c0ffee');
  select tst.set_secret('weather_sweep_secret', 'TEST-SHARED-SECRET-5ca1ab1e');
$f$;
-- Every text value in every table outside the stand-ins that must hold
-- them (vault.secrets, and net.test_requests as pg_net's queue), the
-- function's own source and the cron jobs, searched for the test secrets.
create function tst.secret_hits() returns text language plpgsql as $f$
declare t record; n bigint; hits text := '';
begin
  for t in select c.oid::regclass as rel from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where c.relkind in ('r', 'v', 'm') and s.nspname not in ('pg_catalog', 'information_schema', 'pg_toast', 'tst')
             and c.oid not in ('vault.secrets'::regclass, 'vault.decrypted_secrets'::regclass, 'net.test_requests'::regclass) loop
    execute format('select count(*) from %s x where x::text like ''%%TEST-ANON-JWT%%'' or x::text like ''%%TEST-SHARED-SECRET%%''', t.rel) into n;
    if n > 0 then hits := hits || t.rel::text || ' '; end if;
  end loop;
  if exists (select 1 from pg_proc where (prosrc like '%TEST-ANON-JWT%' or prosrc like '%TEST-SHARED-SECRET%')
             and pronamespace <> 'tst'::regnamespace) then
    hits := hits || 'function-source ';
  end if;
  return coalesce(nullif(trim(hits), ''), 'none');
end $f$;

-- 1. THE JOB --------------------------------------------------------------------------------
select tst.check('cron: one weather-sweep job',
  (select count(*)::text from cron.job where jobname = 'weather-sweep'), '1');
select tst.check('cron: every 15 minutes',
  (select schedule from cron.job where jobname = 'weather-sweep'), '*/15 * * * *');
select tst.check('cron: it only calls the function (no secrets in the command)',
  (select command from cron.job where jobname = 'weather-sweep'), 'select public.weather_sweep_request();');
select tst.check('cron: the minute sweep is still scheduled once',
  (select count(*)::text from cron.job where jobname = 'sweep-landed-messages'), '1');

-- 2. THE FUNCTION'S SETUP ---------------------------------------------------------------------
select tst.check('function: security definer, owned by postgres, search_path pinned',
  (select concat_ws(' ', prosecdef::text, pg_get_userbyid(proowner), array_to_string(proconfig, ','))
   from pg_proc where oid = 'public.weather_sweep_request()'::regprocedure),
  'true postgres search_path=""');
select tst.check('grants: anon cannot execute',
  has_function_privilege('anon', 'public.weather_sweep_request()', 'execute')::text, 'false');
select tst.check('grants: authenticated cannot execute',
  has_function_privilege('authenticated', 'public.weather_sweep_request()', 'execute')::text, 'false');
select tst.check('grants: service_role cannot execute',
  has_function_privilege('service_role', 'public.weather_sweep_request()', 'execute')::text, 'false');
select tst.check('grants: nothing granted to PUBLIC',
  (select count(*)::text from pg_proc p, aclexplode(p.proacl) a
   where p.oid = 'public.weather_sweep_request()'::regprocedure and a.grantee = 0), '0');
select tst.check('anon calling it: permission denied',
  tst.run('anon', null, $$select public.weather_sweep_request()::text$$),
  'ERROR: permission denied for function weather_sweep_request');
select tst.check('authenticated calling it: permission denied',
  tst.run('authenticated', 'aaaaaaaa-0000-0000-0000-000000000001', $$select public.weather_sweep_request()::text$$),
  'ERROR: permission denied for function weather_sweep_request');
select tst.check('lock order: it touches no message or flight-state rows',
  (select (prosrc !~ 'messages|message_flight_state|flight_events')::text
   from pg_proc where oid = 'public.weather_sweep_request()'::regprocedure), 'true');

-- 3. QUIET UNLESS ON AND SET UP ---------------------------------------------------------------
select tst.check('weather is off by default', (select enabled::text from public.weather_config), 'false');
select tst.check('off, no secrets: no call', tst.kick() || '/' || tst.requests(), 'no call/0');
select tst.all_secrets();
select tst.check('off, all secrets set: still no call', tst.kick() || '/' || tst.requests(), 'no call/0');
update public.weather_config set enabled = true;
select tst.set_secret('weather_sweep_url', null);
select tst.check('on, URL secret missing: no call', tst.kick() || '/' || tst.requests(), 'no call/0');
select tst.all_secrets();
select tst.set_secret('weather_sweep_anon_key', null);
select tst.check('on, anon key secret missing: no call', tst.kick() || '/' || tst.requests(), 'no call/0');
select tst.all_secrets();
select tst.set_secret('weather_sweep_secret', null);
select tst.check('on, shared secret missing: no call', tst.kick() || '/' || tst.requests(), 'no call/0');
select tst.all_secrets();
select tst.set_secret('weather_sweep_secret', '');
select tst.check('on, shared secret empty: no call', tst.kick() || '/' || tst.requests(), 'no call/0');

-- 4. ON AND SET UP: ONE REQUEST ---------------------------------------------------------------
select tst.all_secrets();
select tst.check('on, all secrets: one request queued', (tst.kick() <> 'no call')::text || '/' || tst.requests(), 'true/1');
select tst.check('request: POST to the URL secret',
  (select url from net.test_requests order by id desc limit 1), 'https://test-project.example/functions/v1/weather-sweep');
select tst.check('request: exactly the three headers',
  (select headers::text from net.test_requests order by id desc limit 1),
  '{"Content-Type": "application/json", "Authorization": "Bearer TEST-ANON-JWT-c0ffee", "x-weather-sweep-secret": "TEST-SHARED-SECRET-5ca1ab1e"}');
select tst.check('request: small JSON body', (select body::text from net.test_requests order by id desc limit 1), '{"source": "pg_cron"}');
select tst.check('request: short timeout (10 s)', (select timeout_milliseconds::text from net.test_requests order by id desc limit 1), '10000');
select tst.check('switched off again: no more calls',
  (select (update_off is null)::text from (select null as update_off) x) || '/' ||
  (select tst.run('postgres', null, $$update public.weather_config set enabled = false, updated_at = now() returning 'x'$$)) || '/' ||
  tst.kick() || '/' || tst.requests(), 'true/x/no call/1');

-- 5. NO SECRET VALUES ANYWHERE ELSE -------------------------------------------------------------
select tst.check('secrets: in no table, job or function source but Vault (and the pg_net queue)', tst.secret_hits(), 'none');
-- A failing pg_net call whose error quotes the request: the function must
-- swallow it and its warning must not repeat it. Run in a second session so
-- its warnings can be read back.
update public.weather_config set enabled = true;
create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds int default 5000)
returns bigint language plpgsql as $f$
begin
  raise exception 'pg_net failed for % with %', url, headers::text;
end $f$;
\getenv pt_tmp PT_TMP
\! psql -X -q -A -t -d "$PT_DB" -c "select coalesce(public.weather_sweep_request()::text, 'no call')" > "$PT_TMP/kick.out" 2> "$PT_TMP/kick.err"
\set kick_out `cat "$PT_TMP/kick.out"`
\set kick_err `cat "$PT_TMP/kick.err"`
select tst.check('a failing request: no error escapes, nothing sent', :'kick_out', 'no call');
select tst.check('a failing request: a warning with the SQLSTATE only',
  :'kick_err', 'WARNING:  weather_sweep_request: request not queued (SQLSTATE P0001)');
select tst.check('a failing request: the warning holds no secret or URL',
  (:'kick_err' !~ 'TEST-ANON-JWT|TEST-SHARED-SECRET|test-project')::text, 'true');
update public.weather_config set enabled = false;

-- 6. RE-RUNNING THE MIGRATION -------------------------------------------------------------------
select set_config('tst.jobid', (select jobid::text from cron.job where jobname = 'weather-sweep'), false);
\! grep -v -E 'create extension if not exists (pg_cron|pg_net)' "$PT_ROOT/supabase/migrations/20261222140000_weather_sweep_schedule.sql" > "$PT_TMP/rerun.sql"
\set QUIET on
\o /dev/null
\i :pt_tmp/rerun.sql
\i :pt_tmp/rerun.sql
\o
select tst.check('re-run twice: still exactly one weather-sweep job',
  (select count(*)::text from cron.job where jobname = 'weather-sweep'), '1');
select tst.check('re-run: the old job was replaced, same schedule and command',
  (select (jobid::text <> current_setting('tst.jobid'))::text || ' ' || schedule || ' ' || command from cron.job where jobname = 'weather-sweep'),
  'true */15 * * * * select public.weather_sweep_request();');
select tst.check('re-run: grants still closed',
  (has_function_privilege('anon', 'public.weather_sweep_request()', 'execute')
   or has_function_privilege('authenticated', 'public.weather_sweep_request()', 'execute'))::text, 'false');
select tst.check('re-run: weather still off', (select enabled::text from public.weather_config), 'false');

\set QUIET off
select n, case when got is not distinct from expected then 'PASS' else 'FAIL' end as result, name, case when got is not distinct from expected then '' else 'got: ' || coalesce(got, '<null>') || '  expected: ' || coalesce(expected, '<null>') end as detail from tst.results order by n;
select count(*) filter (where got is not distinct from expected) as passed, count(*) filter (where got is distinct from expected) as failed from tst.results;
