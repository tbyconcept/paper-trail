-- Step 9 (PR 2) real weather tests. Run with supabase/tests/run.sh.
-- weather_seed.sql runs just before the migration, so section 1 can check
-- that existing letters are unchanged.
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
-- Send as p_from (after clearing today's caps); the new message id or the error.
create function tst.send(p_from uuid, p_to uuid, p_args text default '') returns text
language plpgsql as $f$
begin
  delete from public.send_limits;
  return tst.run('authenticated', p_from, format(
    $q$select (public.send_message(p_recipient_id => %L, p_content_type => 'typed', p_content_text => 'hello'%s)).id::text$q$,
    p_to, case when p_args = '' then '' else ', ' || p_args end));
end $f$;
create function tst.msg(p_id uuid) returns public.messages language sql as $f$
  select m from public.messages m where m.id = p_id;
$f$;
create function tst.prog(p_id uuid) returns double precision language sql as $f$
  select public.flight_progress_at(tst.msg(p_id), now());
$f$;
create function tst.state(p_id uuid) returns public.message_flight_state language sql as $f$
  select s from public.message_flight_state s where s.message_id = p_id;
$f$;
-- Move a whole flight (departure, anchor, events) so that now is at progress p,
-- as the clock would. Keeps its shape, anchor included.
create function tst.set_progress(p_id uuid, p double precision) returns void language plpgsql as $f$
declare m public.messages; v_shift interval;
begin
  m := tst.msg(p_id);
  v_shift := public.flight_time_at_progress(m, p) - now();
  update public.messages set departed_at = departed_at - v_shift,
    progress_anchor_at = progress_anchor_at - v_shift where id = p_id returning * into m;
  update public.flight_events set occurred_at = occurred_at - v_shift where message_id = p_id;
  update public.message_flight_state
    set story_next_at = public.flight_story_next_at(m, story_next_seq, base_duration_ms)
    where message_id = p_id;
end $f$;
-- Real weather on one flight, as the server applies it.
create function tst.apply(p_id uuid, p_head double precision, p_precip double precision default 0, p_code int default 0)
returns bigint language sql as $f$
  select public.weather_apply_internal(p_id, p_head, p_precip, p_code);
$f$;
-- Run p_sql (as postgres, or as p_uid if given) and return how far the
-- plane's position moved at this instant: now() is the same throughout one
-- statement, so this is the jump the delay itself caused.
create function tst.jump_of(p_id uuid, p_sql text, p_uid uuid default null) returns text language plpgsql as $f$
declare p0 double precision; r text;
begin
  p0 := public.flight_progress_at((select m from public.messages m where m.id = p_id), now());
  if p_uid is null then execute p_sql into r; else r := tst.run('authenticated', p_uid, p_sql); end if;
  return format('%s jump<1e-12:%s', r,
    (abs(public.flight_progress_at((select m from public.messages m where m.id = p_id), now()) - p0) < 1e-12)::text);
end $f$;
create function tst.weather_events(p_id uuid) returns text language sql as $f$
  select coalesce(string_agg(event_type || ':' || (detail->>'severity') || ':' || (detail->>'delay_min'), ',' order by occurred_at), 'none')
  from public.flight_events where message_id = p_id and is_real_weather;
$f$;

insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+1'),  -- A: Toronto
 ('bbbbbbbb-0000-0000-0000-000000000002', '+2'),  -- B: New York, A's and D's contact
 ('dddddddd-0000-0000-0000-000000000004', '+4'),  -- D: Los Angeles, dev tester
 ('eeeeeeee-0000-0000-0000-000000000005', '+5'),  -- S: stranger who writes to A
 ('99999999-0000-0000-0000-000000000009', '+9');  -- X: bystander
update public.users set handle = 'a' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.users set handle = 'b' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.users set handle = 'd' where id = 'dddddddd-0000-0000-0000-000000000004';
update public.users set handle = 's' where id = 'eeeeeeee-0000-0000-0000-000000000005';
update public.users set handle = 'x' where id = '99999999-0000-0000-0000-000000000009';
insert into public.dev_testers (user_id, note) values ('dddddddd-0000-0000-0000-000000000004', 'test');

\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set D '''dddddddd-0000-0000-0000-000000000004'''
\set S '''eeeeeeee-0000-0000-0000-000000000005'''
\set X '''99999999-0000-0000-0000-000000000009'''
\set W1 '''2b000000-0000-0000-0000-000000000001'''

select tst.run('authenticated', :A, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$);
select tst.run('authenticated', :B, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$);
select tst.run('authenticated', :D, $$select public.set_home_city(5368361, 'Los Angeles', 'California', 'United States', 'US', 34.05223, -118.24368)::text$$);
select tst.run('authenticated', :S, $$select public.set_home_city(2643743, 'London', 'England', 'United Kingdom', 'GB', 51.50853, -0.12574)::text$$);
select tst.run('authenticated', :A, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :A));
select tst.run('authenticated', :D, format($$select public.add_contact(%L)::text$$, :B));
select tst.run('authenticated', :B, format($$select public.add_contact(%L)::text$$, :D));

-- 1. EXISTING LETTERS: NOTHING VISIBLE CHANGES ---------------------------------------------------
select tst.check('existing letters: every message row unchanged',
  (select count(*)::text from seedsnap.messages s join public.messages m on m.id = s.id where md5(m::text) <> s.row_md5), '0');
select tst.check('existing letters: every event unchanged, none added',
  (select count(*)::text from seedsnap.events s join public.flight_events e on e.id = s.id where md5(e::text) <> s.row_md5)
  || '/' || ((select count(*) from public.flight_events) - (select count(*) from seedsnap.events))::text, '0/0');
select tst.check('existing letters: the qualifying one is marked eligible, the others not',
  (select string_agg(right(m.id::text, 1) || '=' || s.weather_eligible, ',' order by m.id)
   from public.messages m join public.message_flight_state s on s.message_id = m.id where m.id::text like '2b000000-%'),
  '1=true,2=false,3=false,4=false');
select tst.check('existing letters: no weather delay yet',
  (select sum(weather_delay_ms)::text from public.message_flight_state), '0');
select tst.check('weather is OFF by default', (select enabled::text from public.weather_config), 'false');
select tst.check('one config row only',
  tst.run('postgres', null, $$insert into public.weather_config (id) values (false) returning 'x'$$),
  'ERROR: new row for relation "weather_config" violates check constraint "weather_config_id_check"');
select tst.check('weather off: nothing is claimed',
  tst.run('service_role', null, $$select count(*)::text from public.weather_claim_due(100)$$), '0');
select tst.check('weather off: the claim changed nothing',
  (select count(*)::text from public.message_flight_state where weather_claimed_until is not null or weather_sample_lat is not null), '0');

-- 2. WHO IS ELIGIBLE ----------------------------------------------------------------------------------
select set_config('tst.ab', tst.send(:A, :B), false);                                            -- Toronto -> NY, ~29 h
select set_config('tst.db', tst.send(:D, :B), false);                                            -- LA -> NY, ~8.5 days
select set_config('tst.dbx', tst.send(:D, :B, $$p_delivery_mode => 'express'$$), false);         -- Express
select set_config('tst.dbs', tst.send(:D, :B, $$p_dev_time_scale => 60$$), false);               -- dev-scaled
select set_config('tst.sa', tst.send(:S, :A), false);                                            -- stranger: held
select set_config('tst.dd', tst.send(:D, :D), false);                                            -- to yourself
select tst.check('all sent', (select count(*)::text from public.messages where id::text in (current_setting('tst.ab'), current_setting('tst.db'),
  current_setting('tst.dbx'), current_setting('tst.dbs'), current_setting('tst.sa'), current_setting('tst.dd'))), '6');
select tst.check('Standard Toronto -> New York is eligible, due now',
  (select (weather_eligible and weather_next_check_at <= now())::text from public.message_flight_state where message_id = current_setting('tst.ab')::uuid), 'true');
select tst.check('route coordinates filled at send',
  (select (origin_lat is not null and destination_lat is not null)::text from public.message_routes where message_id = current_setting('tst.ab')::uuid), 'true');
select tst.check('Express never eligible', (tst.state(current_setting('tst.dbx')::uuid)).weather_eligible::text, 'false');
select tst.check('dev-scaled never eligible', (tst.state(current_setting('tst.dbs')::uuid)).weather_eligible::text, 'false');
select tst.check('held plane never eligible (no route)',
  (tst.state(current_setting('tst.sa')::uuid)).weather_eligible::text || '/' ||
  (select count(*) from public.message_routes where message_id = current_setting('tst.sa')::uuid)::text, 'false/0');
select tst.check('letter to yourself never eligible', (tst.state(current_setting('tst.dd')::uuid)).weather_eligible::text, 'false');

-- 3. CLAIMS ------------------------------------------------------------------------------------------
update public.weather_config set enabled = true;
create table tst.claims as select * from public.weather_claim_due(100);
select tst.check('enabled: due eligible flights are claimed (incl. the old W1)',
  (select string_agg(x, ',' order by x) from (select case message_id::text when current_setting('tst.ab') then 'ab' when current_setting('tst.db') then 'db'
     when '2b000000-0000-0000-0000-000000000001' then 'W1' else 'other' end x from tst.claims) y), 'W1,ab,db');
select tst.check('claims are on the 0.25 deg grid',
  (select count(*)::text from tst.claims where lat * 4 <> round(lat * 4) or lon * 4 <> round(lon * 4)), '0');
select tst.check('claim point lies between the two cities (Toronto -> NY)',
  (select (lat between 40.5 and 44 and lon between -79.5 and -73.75)::text from tst.claims where message_id = current_setting('tst.ab')::uuid), 'true');
select tst.check('claim looks ahead: forecast time in the next check window',
  (select (forecast_at > now() and forecast_at <= now() + interval '3 hours')::text from tst.claims where message_id = current_setting('tst.db')::uuid), 'true');
select tst.check('claim stored, rounded, for 10 minutes',
  (select (weather_claimed_until between now() + interval '9 minutes' and now() + interval '10 minutes' and weather_sample_lat * 4 = round(weather_sample_lat * 4))::text
   from public.message_flight_state where message_id = current_setting('tst.ab')::uuid), 'true');
select tst.check('claimed flights are not claimed again', (select count(*)::text from public.weather_claim_due(100)), '0');
select tst.check('Express, held, self and dev-scaled were never claimed',
  (select count(*)::text from tst.claims where message_id::text in (current_setting('tst.dbx'), current_setting('tst.dbs'),
     current_setting('tst.sa'), current_setting('tst.dd'))), '0');

-- 4. APPLY: THE BATCH THE EDGE FUNCTION SENDS ------------------------------------------------------
-- A 30 mph wind straight from New York (bearing from the sample towards NY).
select set_config('tst.bear', (select public.geo_initial_bearing_deg(s.weather_sample_lat, s.weather_sample_lon,
  r.destination_lat, r.destination_lon)::text from public.message_flight_state s join public.message_routes r using (message_id)
  where message_id = current_setting('tst.ab')::uuid), false);
create table tst.before_ab as select duration_ms, departed_at, tst.prog(id) as p from public.messages where id = current_setting('tst.ab')::uuid;
select tst.check('service_role applies a batch',
  tst.run('service_role', null, format($$select public.weather_apply_batch(%L::jsonb)::text$$, jsonb_build_array(jsonb_build_object(
    'message_id', current_setting('tst.ab'), 'wind_mph', 30, 'wind_from_deg', current_setting('tst.bear')::double precision,
    'precip_mm', 0, 'weather_code', 3)))), '1');
-- Window = 29 h / 8 = 3.6 h; slow = 0.30 (30 mph headwind) -> about 65 min, whole minutes.
select tst.check('headwind added delay: window x 0.30, whole minutes',
  (select ((m.duration_ms - b.duration_ms) = floor(least(21600, greatest(3600, s.base_duration_ms / 8000.0)) * 0.30 / 60) * 60000)::text
   from public.messages m, tst.before_ab b, public.message_flight_state s
   where m.id = current_setting('tst.ab')::uuid and s.message_id = m.id), 'true');
select tst.check('departed_at unchanged',
  (select (m.departed_at = b.departed_at)::text from public.messages m, tst.before_ab b where m.id = current_setting('tst.ab')::uuid), 'true');
select tst.check('no jump: progress the same right after the delay (seconds apart)',
  (select (abs(tst.prog(current_setting('tst.ab')::uuid) - p) < 1e-6)::text from tst.before_ab), 'true');
select tst.check('one weather event: strong wind, minutes rounded to 5',
  tst.weather_events(current_setting('tst.ab')::uuid),
  (select 'wind:strong:' || (greatest(5, round((m.duration_ms - b.duration_ms) / 300000.0) * 5))::text
   from public.messages m, tst.before_ab b where m.id = current_setting('tst.ab')::uuid));
select set_config('tst.ab4', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.ab4')::uuid, 0.37);
select tst.check('no jump at the instant of a real-weather delay',
  tst.jump_of(current_setting('tst.ab4')::uuid, format($$select (public.weather_apply_internal(%L, 30, 3, 95) > 0)::text$$, current_setting('tst.ab4'))),
  'true jump<1e-12:true');
select tst.check('state: delay recorded, claim cleared, next check set',
  (select (weather_delay_ms > 0 and weather_claimed_until is null and weather_last_check_at > now() - interval '1 minute'
           and weather_next_check_at > now() and weather_failures = 0)::text
   from public.message_flight_state where message_id = current_setting('tst.ab')::uuid), 'true');
select tst.check('the same batch again applies nothing (no longer claimed)',
  tst.run('service_role', null, format($$select public.weather_apply_batch(%L::jsonb)::text$$, jsonb_build_array(jsonb_build_object(
    'message_id', current_setting('tst.ab'), 'wind_mph', 30, 'wind_from_deg', current_setting('tst.bear')::double precision))))
  || '/' || (tst.weather_events(current_setting('tst.ab')::uuid) ~ '^wind:strong:\d+$')::text, '0/true');
select tst.check('batch: junk input applies nothing',
  tst.run('service_role', null, $$select public.weather_apply_batch('{"a":1}'::jsonb)::text$$), '0');
select tst.check('sender and recipient see the same log, weather line included',
  (tst.run('authenticated', :A, format($$select string_agg(concat_ws('|', event_type, detail, is_real_weather), ' ' order by occurred_at, id) from public.get_flight_log(%L)$$, current_setting('tst.ab')))
   = tst.run('authenticated', :B, format($$select string_agg(concat_ws('|', event_type, detail, is_real_weather), ' ' order by occurred_at, id) from public.get_flight_log(%L)$$, current_setting('tst.ab')))
   and tst.run('authenticated', :B, format($$select string_agg(event_type, ',') from public.get_flight_log(%L) where is_real_weather$$, current_setting('tst.ab'))) = 'wind')::text, 'true');

-- 5. THE FORMULA ----------------------------------------------------------------------------------------
select tst.check('slowdown: 10 mph headwind = 0.10 wind', (select slow::numeric(4,2) || ' ' || condition from public.weather_slowdown(10, 0, 0)), '0.10 wind');
select tst.check('slowdown: light rain = 0.05 rain', (select slow::numeric(4,2) || ' ' || condition from public.weather_slowdown(0, 0.6, 61)), '0.05 rain');
select tst.check('slowdown: heavy rain = 0.10 rain', (select slow::numeric(4,2) || ' ' || condition from public.weather_slowdown(0, 3, 63)), '0.10 rain');
select tst.check('slowdown: thunderstorm = 0.15 storm', (select slow::numeric(4,2) || ' ' || condition from public.weather_slowdown(0, 0, 95)), '0.15 storm');
select tst.check('slowdown: capped at 0.30', (select slow::numeric(4,2) || ' ' || condition from public.weather_slowdown(40, 3, 95)), '0.30 wind');
select tst.check('slowdown: tailwind counts 0', (select slow::numeric(4,2)::text from public.weather_slowdown(-25, 0, 0)), '0.00');
select set_config('tst.ab2', tst.send(:A, :B), false);
select tst.check('tailwind adds nothing', tst.apply(current_setting('tst.ab2')::uuid, -25)::text || '/' || tst.weather_events(current_setting('tst.ab2')::uuid), '0/none');
-- 1 mph over a 3.6 h window = about 2 minutes: under the 5-minute minimum.
select tst.check('a delay under 5 minutes adds nothing', tst.apply(current_setting('tst.ab2')::uuid, 1)::text || '/' || tst.weather_events(current_setting('tst.ab2')::uuid), '0/none');
select tst.check('a check without delay still counts as a check',
  (select (weather_last_check_at > now() - interval '1 minute' and weather_next_check_at > now())::text from public.message_flight_state where message_id = current_setting('tst.ab2')::uuid), 'true');
select tst.set_progress(current_setting('tst.ab2')::uuid, 1 - 240000.0 / (select duration_ms from public.messages where id = current_setting('tst.ab2')::uuid));
select tst.check('nothing in the final 5 minutes', tst.apply(current_setting('tst.ab2')::uuid, 30, 3, 95)::text, '0');
select tst.check('final 5 minutes: timing untouched', (select (progress_anchor = 0)::text from public.messages where id = current_setting('tst.ab2')::uuid), 'true');
-- Merging: the same condition within 24 hours adds to the last event.
select set_config('tst.ab3', tst.send(:A, :B), false);
select tst.apply(current_setting('tst.ab3')::uuid, 12);
select tst.apply(current_setting('tst.ab3')::uuid, 25);
-- Each delay's label is rounded to 5 minutes, then added: the merged label is
-- a multiple of 5 within 5 minutes per delay of the true total.
select tst.check('same condition within a day: one event, minutes added, strongest severity',
  (select split_part(e, ':', 1) || ':' || split_part(e, ':', 2) || ':' ||
     (split_part(e, ':', 3)::int % 5 = 0 and abs(split_part(e, ':', 3)::int - d / 60000.0) <= 10)::text
   from (select tst.weather_events(current_setting('tst.ab3')::uuid) e,
                (select weather_delay_ms from public.message_flight_state where message_id = current_setting('tst.ab3')::uuid) d) x),
  'wind:strong:true');
select tst.apply(current_setting('tst.ab3')::uuid, 0, 3, 63);
select tst.check('a different condition gets its own event',
  (select count(*)::text from public.flight_events where message_id = current_setting('tst.ab3')::uuid and is_real_weather), '2');

-- 6. NO BACKWARD JUMP --------------------------------------------------------------------------------
-- 200 delays at random points of an 8.5-day flight, about a third of them
-- back to back, through the shared writer (dev mode, so the final minutes
-- and small delays are tried too). Reports: the largest jump in position at
-- the moment of a delay; how often the plane ended up AHEAD of where it would
-- have been later on (it must only slow); and how often duration went down or
-- departed_at moved.
create function tst.jump_check(p_id uuid, n int) returns text language plpgsql as $f$
declare m public.messages; p0 double precision; p1 double precision; f0 double precision; f1 double precision;
        worst double precision := 0; ahead int := 0; bad int := 0; dur0 bigint; dep0 timestamptz;
begin
  perform setseed(0.42);
  for i in 1 .. n loop
    perform tst.set_progress(p_id, 0.01 + random() * 0.98);
    m := tst.msg(p_id);
    p0 := public.flight_progress_at(m, now());
    f0 := public.flight_progress_at(m, now() + interval '1 hour');
    dur0 := m.duration_ms; dep0 := m.departed_at;
    perform public.flight_add_delay_internal(p_id, (random() * 600000)::bigint, 'wind', 'light', true);
    if random() < 0.35 then
      perform public.flight_add_delay_internal(p_id, (random() * 600000)::bigint, 'rain', 'light', true);
    end if;
    m := tst.msg(p_id);
    p1 := public.flight_progress_at(m, now());
    f1 := public.flight_progress_at(m, now() + interval '1 hour');
    worst := greatest(worst, abs(p1 - p0));
    if f1 > f0 + 1e-12 then ahead := ahead + 1; end if;
    if m.duration_ms < dur0 or m.departed_at <> dep0 then bad := bad + 1; end if;
  end loop;
  return format('jump<1e-9:%s ahead:%s bad:%s', (worst < 1e-9)::text, ahead, bad);
end $f$;
-- Over the whole flight after all those delays: sampled progress never goes down.
create function tst.timeline_check(p_id uuid) returns text language plpgsql as $f$
declare m public.messages; prev double precision := -1; p double precision; drops int := 0; t timestamptz;
begin
  m := tst.msg(p_id);
  for i in 0 .. 2000 loop
    t := m.departed_at - interval '1 hour' + (public.flight_arrival_at(m) - m.departed_at + interval '2 hours') * (i / 2000.0);
    p := public.flight_progress_at(m, t);
    if p < prev - 1e-12 then drops := drops + 1; end if;
    prev := p;
  end loop;
  return format('drops:%s', drops);
end $f$;
select set_config('tst.jump', tst.send(:D, :B), false);
select tst.check('200 random delays (some back to back): position continuous, only slower, duration only grows',
  tst.jump_check(current_setting('tst.jump')::uuid, 200), 'jump<1e-9:true ahead:0 bad:0');
select tst.check('after them, progress never decreases over the whole flight',
  tst.timeline_check(current_setting('tst.jump')::uuid), 'drops:0');
select tst.check('anchor stays inside 0..1 and after departure',
  (select (progress_anchor >= 0 and progress_anchor < 1 and progress_anchor_at >= departed_at)::text from public.messages where id = current_setting('tst.jump')::uuid), 'true');

-- 7. THE CAP ---------------------------------------------------------------------------------------------
-- 1,000 thunderstorm checks with heavy rain and a gale on each flight.
create function tst.storm(p_id uuid, n int) returns text language plpgsql as $f$
declare v bigint; worst_ratio double precision := 0; s public.message_flight_state; w double precision;
begin
  for i in 1 .. n loop
    s := tst.state(p_id);
    w := least(public.weather_check_interval_sec(s.base_duration_ms),
               extract(epoch from public.flight_arrival_at(tst.msg(p_id)) - now()));
    v := tst.apply(p_id, 60, 10, 95);
    if v > 0 then worst_ratio := greatest(worst_ratio, v / (w * 1000)); end if;
  end loop;
  s := tst.state(p_id);
  -- The last few minutes of room can stay unused: real weather adds whole
  -- minutes and nothing under 5.
  return format('total=cap:%s per-check<=0.30:%s',
    (s.weather_delay_ms <= floor(least(0.15 * s.base_duration_ms, 86400000))
     and s.weather_delay_ms > floor(least(0.15 * s.base_duration_ms, 86400000)) - 300000)::text,
    (worst_ratio <= 0.30 + 1e-9)::text);
end $f$;
select set_config('tst.capab', tst.send(:A, :B), false);   -- ~29 h: cap is 15%
select set_config('tst.capdb', tst.send(:D, :B), false);   -- ~8.5 days: cap is 24 h
select tst.check('1,000 storms on a 29 h flight: total delay stops at 15% (within 5 min), each check <= 0.30 x window',
  tst.storm(current_setting('tst.capab')::uuid, 1000), 'total=cap:true per-check<=0.30:true');
select tst.check('1,000 storms on an 8.5-day flight: total delay stops at 24 hours',
  tst.storm(current_setting('tst.capdb')::uuid, 1000) || ' ' || ((tst.state(current_setting('tst.capdb')::uuid)).weather_delay_ms / 3600000)::text,
  'total=cap:true per-check<=0.30:true 24');
select tst.check('1,000 storms on a 29 h flight: never over 15%',
  (select (weather_delay_ms <= floor(0.15 * base_duration_ms))::text from public.message_flight_state where message_id = current_setting('tst.capab')::uuid), 'true');
select tst.check('capped flight: duration = promised + weather delay',
  (select (m.duration_ms = s.base_duration_ms + s.weather_delay_ms)::text from public.messages m join public.message_flight_state s on s.message_id = m.id
   where m.id = current_setting('tst.capdb')::uuid), 'true');
select tst.check('capped flight: weather events merged, not one per check',
  (select (count(*) <= 3)::text from public.flight_events where message_id = current_setting('tst.capdb')::uuid and is_real_weather), 'true');

-- 8. NEVER: EXPRESS, HELD, SELF, DEV-SCALED, LANDED --------------------------------------------------
select tst.check('Express: no weather applied', tst.apply(current_setting('tst.dbx')::uuid, 60, 10, 95)::text, '0');
select tst.check('Express: the writer refuses it too', public.flight_add_delay_internal(current_setting('tst.dbx')::uuid, 3600000, 'wind', 'strong')::text, '0');
select tst.check('held plane: no weather applied', tst.apply(current_setting('tst.sa')::uuid, 60, 10, 95)::text, '0');
select tst.check('held plane: the writer refuses it, even in dev mode', public.flight_add_delay_internal(current_setting('tst.sa')::uuid, 3600000, 'wind', 'strong', true)::text, '0');
select tst.check('dev-scaled: no real weather', tst.apply(current_setting('tst.dbs')::uuid, 60, 10, 95)::text, '0');
select tst.check('to yourself: no real weather', tst.apply(current_setting('tst.dd')::uuid, 60, 10, 95)::text, '0');
select tst.check('none of them changed timing or got a weather event',
  (select count(*)::text from public.messages m where m.id::text in (current_setting('tst.dbx'), current_setting('tst.sa'),
     current_setting('tst.dbs'), current_setting('tst.dd')) and (m.progress_anchor <> 0 or exists (select 1 from public.flight_events e
     where e.message_id = m.id and e.is_real_weather))), '0');
select tst.check('bad condition is refused', tst.run('postgres', null,
  format($$select public.flight_add_delay_internal(%L, 60000, 'hail', 'strong')::text$$, current_setting('tst.ab2'))), 'ERROR: bad weather condition');

-- 9. DELAYS AND LANDING -----------------------------------------------------------------------------
-- Put tst.ab just past its ORIGINAL arrival: the delay means it hasn't arrived.
select tst.set_progress(current_setting('tst.ab')::uuid, 0.5);
create table tst.orig as select m.departed_at + make_interval(secs => s.base_duration_ms / 1000.0) as arrival
  from public.messages m join public.message_flight_state s on s.message_id = m.id where m.id = current_setting('tst.ab')::uuid;
update public.messages m set departed_at = m.departed_at - ((select arrival from tst.orig) - now()) - interval '1 minute',
  progress_anchor_at = m.progress_anchor_at - ((select arrival from tst.orig) - now()) - interval '1 minute'
  where m.id = current_setting('tst.ab')::uuid;
select tst.check('past the promised arrival but delayed: still in flight',
  (select (now() < public.flight_arrival_at(m))::text from public.messages m where m.id = current_setting('tst.ab')::uuid), 'true');
select tst.check('land_message: NOT_YET_LANDED after a delay',
  tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.ab'))), 'ERROR: NOT_YET_LANDED');
select tst.check('recipient: the letter stays sealed until the new arrival',
  tst.run('authenticated', :B, format($$select coalesce(content_text, 'sealed') from public.visible_messages where id = %L$$, current_setting('tst.ab'))), 'sealed');
select count(*) from public.sweep_landed_messages();
select tst.check('the sweep does not land it early', (select status from public.messages where id = current_setting('tst.ab')::uuid), 'in_flight');
select tst.set_progress(current_setting('tst.ab')::uuid, 1.0001);
select tst.check('at the new arrival it lands',
  tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.ab'))), 'landed');
select tst.check('landed: opens for the recipient',
  tst.run('authenticated', :B, format($$select content_text from public.visible_messages where id = %L$$, current_setting('tst.ab'))), 'hello');
select tst.check('landed: no more weather', tst.apply(current_setting('tst.ab')::uuid, 60, 10, 95)::text, '0');
select tst.check('landed: not claimed any more',
  (select count(*)::text from public.weather_claim_due(100) where message_id = current_setting('tst.ab')::uuid), '0');

-- 10. DEFER -------------------------------------------------------------------------------------------
select set_config('tst.df', tst.send(:A, :B), false);
create table tst.df_before as select duration_ms, progress_anchor from public.messages where id = current_setting('tst.df')::uuid;
create function tst.defer_steps(p_id uuid) returns text language plpgsql as $f$
declare out text := '';
begin
  for i in 1 .. 6 loop
    if tst.run('service_role', null, format('select public.weather_defer(array[%L]::uuid[])::text', p_id)) like 'ERROR%' then
      return 'service_role could not defer';
    end if;
    out := out || extract(epoch from (tst.state(p_id)).weather_next_check_at - now())::int / 60 || ' ';
  end loop;
  return trim(out);
end $f$;
select tst.check('defer backs off 30 min, 1 h, 2 h, 4 h, then 6 h',
  tst.defer_steps(current_setting('tst.df')::uuid), '30 60 120 240 360 360');
select tst.check('defer: failures counted, claim cleared, timing unchanged',
  (select (s.weather_failures = 6 and s.weather_claimed_until is null and m.duration_ms = b.duration_ms and m.progress_anchor = b.progress_anchor)::text
   from public.message_flight_state s join public.messages m on m.id = s.message_id, tst.df_before b
   where s.message_id = current_setting('tst.df')::uuid), 'true');
select tst.check('a successful check resets the failures',
  tst.apply(current_setting('tst.df')::uuid, 0)::text || '/' || (tst.state(current_setting('tst.df')::uuid)).weather_failures::text, '0/0');

-- 11. PRIVACY AND GRANTS ---------------------------------------------------------------------------
select tst.check('weather events hold only severity and delay_min',
  (select count(*)::text from public.flight_events where is_real_weather
     and (select array_agg(k order by k) from jsonb_object_keys(detail) k) <> array['delay_min', 'severity']), '0');
select tst.check('weather severities and minutes are well formed',
  (select count(*)::text from public.flight_events where is_real_weather
     and not (detail->>'severity' in ('light', 'moderate', 'strong') and (detail->>'delay_min')::int >= 1)), '0');
select tst.check('story events still hold only the variant',
  (select count(*)::text from public.flight_events where story_seq is not null and detail - 'variant' <> '{}'::jsonb), '0');
select tst.check('client cannot read flight state (weather columns)',
  tst.run('authenticated', :A, $$select count(weather_sample_lat)::text from public.message_flight_state$$), 'ERROR: permission denied for table message_flight_state');
select tst.check('client cannot read weather_config',
  tst.run('authenticated', :A, $$select enabled::text from public.weather_config$$), 'ERROR: permission denied for table weather_config');
select tst.check('client cannot change weather_config',
  tst.run('authenticated', :A, $$update public.weather_config set enabled = false returning 'x'$$), 'ERROR: permission denied for table weather_config');
select tst.check('client cannot read route coordinates',
  tst.run('authenticated', :A, $$select count(destination_lat)::text from public.message_routes$$), 'ERROR: permission denied for table message_routes');
select tst.check('client cannot claim', tst.run('authenticated', :A, $$select count(*)::text from public.weather_claim_due(1)$$), 'ERROR: permission denied for function weather_claim_due');
select tst.check('client cannot apply', tst.run('authenticated', :A, $$select public.weather_apply_batch('[]')::text$$), 'ERROR: permission denied for function weather_apply_batch');
select tst.check('client cannot defer', tst.run('authenticated', :A, $$select public.weather_defer(array[]::uuid[])::text$$), 'ERROR: permission denied for function weather_defer');
select tst.check('client cannot call the writer', tst.run('authenticated', :A,
  format($$select public.flight_add_delay_internal(%L, 60000, 'wind', 'strong')::text$$, current_setting('tst.df'))), 'ERROR: permission denied for function flight_add_delay_internal');
select tst.check('client cannot call weather_apply_internal', tst.run('authenticated', :A,
  format($$select public.weather_apply_internal(%L, 30, 0, 0)::text$$, current_setting('tst.df'))), 'ERROR: permission denied for function weather_apply_internal');
select tst.check('client cannot call weather helpers', tst.run('authenticated', :A,
  $$select (public.weather_slowdown(1, 1, 1)).slow::text$$), 'ERROR: permission denied for function weather_slowdown');
select tst.check('client cannot call geo_point_at', tst.run('authenticated', :A,
  $$select count(*)::text from public.geo_point_at(0, 0, 1, 1, 0.5)$$), 'ERROR: permission denied for function geo_point_at');
select tst.check('service_role cannot call the writer directly (helpers: nobody)', tst.run('service_role', null,
  format($$select public.flight_add_delay_internal(%L, 60000, 'wind', 'strong')::text$$, current_setting('tst.df'))), 'ERROR: permission denied for function flight_add_delay_internal');
select tst.check('service_role cannot call weather_check_interval_sec', tst.run('service_role', null,
  $$select public.weather_check_interval_sec(1)::text$$), 'ERROR: permission denied for function weather_check_interval_sec');
select tst.check('anon cannot claim', tst.run('anon', null, $$select count(*)::text from public.weather_claim_due(1)$$), 'ERROR: permission denied for function weather_claim_due');
select tst.check('anon cannot apply', tst.run('anon', null, $$select public.weather_apply_batch('[]')::text$$), 'ERROR: permission denied for function weather_apply_batch');
select tst.check('anon cannot defer', tst.run('anon', null, $$select public.weather_defer(array[]::uuid[])::text$$), 'ERROR: permission denied for function weather_defer');
select tst.check('anon cannot use the dev function', tst.run('anon', null,
  format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.df'))), 'ERROR: permission denied for function dev_apply_weather');
select tst.check('anon cannot read flight_events', tst.run('anon', null, $$select count(*)::text from public.flight_events$$), 'ERROR: permission denied for table flight_events');
select tst.check('held plane: recipient sees no events at all',
  tst.run('authenticated', :A, format($$select count(*)::text from public.flight_events where message_id = %L$$, current_setting('tst.sa'))), '0');
select tst.check('bystander: no weather events visible',
  tst.run('authenticated', :X, $$select count(*)::text from public.flight_events where is_real_weather$$), '0');

-- 12. DEV-ONLY(weather): dev_apply_weather ------------------------------------------------------------
-- D's letter to yourself: 5 minutes (floor) +- offset, so the cap is about 45 s.
select tst.check('dev: own short letter, 10 min asked -> the cap (15% of the flight)',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 10)::text$$, current_setting('tst.dd'))),
  (select floor(0.15 * base_duration_ms)::bigint::text from public.message_flight_state where message_id = current_setting('tst.dd')::uuid));
select tst.check('dev: event logged, at least 1 minute',
  tst.weather_events(current_setting('tst.dd')::uuid), 'wind:moderate:1');
select tst.check('dev: cap reached, a second call adds nothing',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 10)::text$$, current_setting('tst.dd'))), '0');
select set_config('tst.dd2', tst.send(:D, :D), false);
select tst.set_progress(current_setting('tst.dd2')::uuid, 1 - 120000.0 / (select duration_ms from public.messages where id = current_setting('tst.dd2')::uuid));
select tst.check('dev: works in the final minutes (2 min left), and the plane does not move',
  regexp_replace(tst.jump_of(current_setting('tst.dd2')::uuid,
    format($$select (public.dev_apply_weather(%L, 1, 'storm', 'strong') > 0)::text$$, current_setting('tst.dd2')), :D), '^true ', 'added '),
  'added jump<1e-12:true');
select tst.check('dev: a dev-scaled letter works too',
  (tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 1)::text$$, current_setting('tst.dbs')))::bigint > 0)::text, 'true');
select tst.check('dev: Express adds nothing',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.dbx'))), '0');
select set_config('tst.dl', tst.send(:D, :B), false);
select tst.set_progress(current_setting('tst.dl')::uuid, 1.0001);
select tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, current_setting('tst.dl')));
select tst.check('dev: a landed letter adds nothing',
  (select status from public.messages where id = current_setting('tst.dl')::uuid) || '/' ||
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.dl'))), 'landed/0');
select tst.check('dev: not a dev tester -> refused',
  tst.run('authenticated', :A, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.df'))), 'ERROR: DEV_ONLY: not allowed');
select tst.check('dev: a letter you received -> refused',
  tst.run('authenticated', :B, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.db'))), 'ERROR: DEV_ONLY: not allowed');
insert into public.dev_testers (user_id, note) values (:S, 'test');
select tst.check('dev: a held plane -> refused (even your own)',
  tst.run('authenticated', :S, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.sa'))), 'ERROR: DEV_ONLY: not allowed');
delete from public.dev_testers where user_id = :S;
select tst.check('dev: 0 minutes -> refused',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 0)::text$$, current_setting('tst.db'))), 'ERROR: DEV_ONLY: delay must be 1-1440 minutes');
select tst.check('dev: 1441 minutes -> refused',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 1441)::text$$, current_setting('tst.db'))), 'ERROR: DEV_ONLY: delay must be 1-1440 minutes');
select tst.check('dev: null minutes -> refused',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, null)::text$$, current_setting('tst.db'))), 'ERROR: DEV_ONLY: delay must be 1-1440 minutes');
select tst.check('dev: unknown condition -> refused',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 5, 'hail')::text$$, current_setting('tst.db'))), 'ERROR: bad weather condition');
select tst.check('dev: unknown severity -> refused',
  tst.run('authenticated', :D, format($$select public.dev_apply_weather(%L, 5, 'wind', 'epic')::text$$, current_setting('tst.db'))), 'ERROR: bad weather condition');
select tst.check('dev: removed from dev_testers -> refused',
  (select tst.run('authenticated', :X, format($$select public.dev_apply_weather(%L, 5)::text$$, current_setting('tst.db')))), 'ERROR: DEV_ONLY: not allowed');

-- 13. LOCK ORDER: MESSAGE FIRST, THEN ITS FLIGHT STATE --------------------------------------------
-- A real second session (dblink, "B") runs the REAL weather functions while
-- this session ("A") holds one of the two rows. Two checks per writer:
--  * A holds the MESSAGE: B must wait on it while holding nothing, so A can
--    still take the state row ('got it'). A writer that took the state first
--    would hold it here, and A would get 'blocked': with A then waiting for
--    the state and B for the message, that is a deadlock.
--  * A holds the STATE: B must already have the message when it stops to
--    wait for the state, so A can't take the message ('blocked'). A
--    state-first writer would be waiting on the state holding nothing
--    ('got it').
-- Then the sweep and the delay writer run at the same time on one letter,
-- each way round, and both finish. The batch, claim and defer never wait.
create extension if not exists dblink;
create function tst.conn() returns text language sql as $f$
  select format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()) $f$;
create function tst.b_wait() returns text language plpgsql as $f$
begin
  perform pg_stat_clear_snapshot();
  return (select coalesce(wait_event_type, 'none') from pg_stat_activity where pid = current_setting('tst.bpid')::int);
end $f$;
create function tst.try_lock(p_what text, p_id uuid) returns text language plpgsql as $f$
begin
  if p_what = 'state' then
    perform 1 from public.message_flight_state where message_id = p_id for update nowait;
  else
    perform 1 from public.messages where id = p_id for update nowait;
  end if;
  return 'got it';
exception when lock_not_available then return 'blocked';
end $f$;
-- Open session B, optionally as a role and user.
create function tst.b_open(p_role text default null, p_uid uuid default null) returns void language plpgsql as $f$
begin
  perform dblink_connect('b', tst.conn());
  if p_uid is not null then perform dblink_exec('b', format('set request.jwt.claim.sub = %L', p_uid)); end if;
  if p_role is not null then perform dblink_exec('b', format('set role %I', p_role)); end if;
  perform set_config('tst.bpid', (select p::text from dblink('b', 'select pg_backend_pid()') t(p int)), false);
end $f$;
-- The four writers B runs, by name, on letter p_id.
create function tst.writer_sql(p_name text, p_id text) returns text language sql as $f$
  select case p_name
    when 'flight_add_delay_internal' then format($q$select public.flight_add_delay_internal(%L, 600000, 'wind', 'light')::text$q$, p_id)
    when 'weather_apply_internal' then format($q$select public.weather_apply_internal(%L, 30, 3, 95)::text$q$, p_id)
    when 'dev_apply_weather' then format($q$select public.dev_apply_weather(%L, 10)::text$q$, p_id)
  end $f$;

-- flight_add_delay_internal and weather_apply_internal on A's letters,
-- dev_apply_weather (as dev tester D) on D's.
select set_config('tst.lk1', tst.send(:A, :B), false);
select set_config('tst.lk2', tst.send(:A, :B), false);
select set_config('tst.lk3', tst.send(:D, :B), false);
select tst.set_progress(current_setting('tst.lk1')::uuid, 0.3);
select tst.set_progress(current_setting('tst.lk2')::uuid, 0.3);
select tst.set_progress(current_setting('tst.lk3')::uuid, 0.3);

-- A holds the message.
select tst.b_open();
begin;
select id from public.messages where id = current_setting('tst.lk1')::uuid for update;
select dblink_send_query('b', tst.writer_sql('flight_add_delay_internal', current_setting('tst.lk1')));
select pg_sleep(0.5);
select tst.check('lock order, flight_add_delay_internal, message held: waits for the message', tst.b_wait(), 'Lock');
select tst.check('lock order, flight_add_delay_internal, message held: holds no state row meanwhile', tst.try_lock('state', current_setting('tst.lk1')::uuid), 'got it');
commit;
select tst.check('lock order, flight_add_delay_internal, message held: then adds the delay', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

select tst.b_open();
begin;
select id from public.messages where id = current_setting('tst.lk2')::uuid for update;
select dblink_send_query('b', tst.writer_sql('weather_apply_internal', current_setting('tst.lk2')));
select pg_sleep(0.5);
select tst.check('lock order, weather_apply_internal, message held: waits for the message', tst.b_wait(), 'Lock');
select tst.check('lock order, weather_apply_internal, message held: holds no state row meanwhile', tst.try_lock('state', current_setting('tst.lk2')::uuid), 'got it');
commit;
select tst.check('lock order, weather_apply_internal, message held: then adds the delay', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

select tst.b_open('authenticated', :D);
begin;
select id from public.messages where id = current_setting('tst.lk3')::uuid for update;
select dblink_send_query('b', tst.writer_sql('dev_apply_weather', current_setting('tst.lk3')));
select pg_sleep(0.5);
select tst.check('lock order, dev_apply_weather, message held: waits for the message', tst.b_wait(), 'Lock');
select tst.check('lock order, dev_apply_weather, message held: holds no state row meanwhile', tst.try_lock('state', current_setting('tst.lk3')::uuid), 'got it');
commit;
select tst.check('lock order, dev_apply_weather, message held: then adds the delay', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

-- A holds only the state.
select tst.b_open();
begin;
select message_id from public.message_flight_state where message_id = current_setting('tst.lk1')::uuid for update;
select dblink_send_query('b', tst.writer_sql('flight_add_delay_internal', current_setting('tst.lk1')));
select pg_sleep(0.5);
select tst.check('lock order, flight_add_delay_internal, state held: waits for the state', tst.b_wait(), 'Lock');
select tst.check('lock order, flight_add_delay_internal, state held: already holds the message', tst.try_lock('message', current_setting('tst.lk1')::uuid), 'blocked');
commit;
select tst.check('lock order, flight_add_delay_internal, state held: then adds the delay', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

select tst.b_open();
begin;
select message_id from public.message_flight_state where message_id = current_setting('tst.lk2')::uuid for update;
select dblink_send_query('b', tst.writer_sql('weather_apply_internal', current_setting('tst.lk2')));
select pg_sleep(0.5);
select tst.check('lock order, weather_apply_internal, state held: waits for the state', tst.b_wait(), 'Lock');
select tst.check('lock order, weather_apply_internal, state held: already holds the message', tst.try_lock('message', current_setting('tst.lk2')::uuid), 'blocked');
commit;
select tst.check('lock order, weather_apply_internal, state held: then finishes', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

select tst.b_open('authenticated', :D);
begin;
select message_id from public.message_flight_state where message_id = current_setting('tst.lk3')::uuid for update;
select dblink_send_query('b', tst.writer_sql('dev_apply_weather', current_setting('tst.lk3')));
select pg_sleep(0.5);
select tst.check('lock order, dev_apply_weather, state held: waits for the state', tst.b_wait(), 'Lock');
select tst.check('lock order, dev_apply_weather, state held: already holds the message', tst.try_lock('message', current_setting('tst.lk3')::uuid), 'blocked');
commit;
select tst.check('lock order, dev_apply_weather, state held: then adds the delay', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');

-- The sweep (story moment due) and the real delay writer on one letter at
-- the same time, each way round: no deadlock, both finish.
select set_config('tst.lk4', tst.send(:A, :B), false);
select tst.set_progress(current_setting('tst.lk4')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.lk4')::uuid, 'standard',
     (tst.state(current_setting('tst.lk4')::uuid)).base_duration_ms) where seq = 1));
select tst.b_open();
begin;
select public.flight_story_reveal(current_setting('tst.lk4')::uuid);   -- A: the sweep's story step, holds message + state
select dblink_send_query('b', tst.writer_sql('flight_add_delay_internal', current_setting('tst.lk4')));
select pg_sleep(0.5);
select tst.check('sweep then delay: the delay waits for the message', tst.b_wait(), 'Lock');
commit;
select tst.check('sweep then delay: both finish, delay added', (select (x::bigint > 0)::text from dblink_get_result('b') t(x text)), 'true');
select dblink_disconnect('b');
select tst.set_progress(current_setting('tst.lk4')::uuid,
  (select at_progress + 0.01 from public.flight_story_plan(current_setting('tst.lk4')::uuid, 'standard',
     (tst.state(current_setting('tst.lk4')::uuid)).base_duration_ms) where seq = 2));
select tst.b_open();
begin;
select public.flight_add_delay_internal(current_setting('tst.lk4')::uuid, 600000, 'rain', 'light');  -- A: delay, holds message + state
select dblink_send_query('b', 'select count(*)::text from public.sweep_landed_messages()');
select pg_sleep(0.5);
select tst.check('delay then sweep: the sweep waits for the message', tst.b_wait(), 'Lock');
commit;
select tst.check('delay then sweep: both finish', (select (x is not null)::text from dblink_get_result('b') t(x text)), 'true');
select tst.check('delay then sweep: the sweep wrote the second moment', (select count(*)::text from public.flight_events where message_id = current_setting('tst.lk4')::uuid and story_seq is not null), '2');
select dblink_disconnect('b');

-- The batch never waits: a busy letter is skipped and keeps its claim.
select set_config('tst.lk5', tst.send(:A, :B), false);
select count(*) from public.weather_claim_due(500);
select tst.b_open('service_role');
begin;
select id from public.messages where id = current_setting('tst.lk5')::uuid for update;
select tst.check('batch, message busy: returns at once, applies nothing',
  (select x from dblink('b', format($q$select public.weather_apply_batch(%L::jsonb)::text$q$, jsonb_build_array(jsonb_build_object(
    'message_id', current_setting('tst.lk5'), 'wind_mph', 30, 'wind_from_deg', 0))::text)) t(x text)), '0');
commit;
select tst.check('batch, message busy: the claim is kept for the next run',
  ((tst.state(current_setting('tst.lk5')::uuid)).weather_claimed_until > now())::text, 'true');
-- Claim and defer never wait either: a busy state row is skipped.
update public.message_flight_state set weather_claimed_until = null, weather_next_check_at = now() - interval '1 minute'
  where message_id = current_setting('tst.lk5')::uuid;
begin;
select message_id from public.message_flight_state where message_id = current_setting('tst.lk5')::uuid for update;
select tst.check('claim, state busy: returns at once, skips it',
  (select count(*)::text from dblink('b', 'select message_id from public.weather_claim_due(500)') t(m uuid) where m = current_setting('tst.lk5')::uuid), '0');
select tst.check('defer, state busy: returns at once, skips it',
  (select coalesce(x, 'returned') from dblink('b', format($q$select public.weather_defer(array[%L]::uuid[])::text$q$, current_setting('tst.lk5'))) t(x text)), 'returned');
commit;
select tst.check('claim and defer while busy changed nothing',
  (select (weather_failures = 0 and weather_claimed_until is null)::text from public.message_flight_state where message_id = current_setting('tst.lk5')::uuid), 'true');
select dblink_disconnect('b');

-- 14. ACCOUNT DELETE -----------------------------------------------------------------------------------
create table tst.d_msgs as select id from public.messages where sender_id = :D or recipient_id = :D;
delete from auth.users where id = :D;
select tst.check('account delete: flight state (weather columns included) of their letters gone',
  (select count(*)::text from public.message_flight_state where message_id in (select id from tst.d_msgs)), '0');
select tst.check('account delete: their weather events gone',
  (select count(*)::text from public.flight_events where message_id in (select id from tst.d_msgs)), '0');
select tst.check('account delete: no orphans anywhere',
  (select count(*)::text from public.message_flight_state s where not exists (select 1 from public.messages m where m.id = s.message_id)), '0');
select tst.check('account delete: other letters keep their weather',
  (select (count(*) > 0)::text from public.flight_events where is_real_weather and message_id = current_setting('tst.ab3')::uuid), 'true');

\set QUIET off
select n, case when got is not distinct from expected then 'PASS' else 'FAIL' end as result, name, case when got is not distinct from expected then '' else 'got: ' || coalesce(got, '<null>') || '  expected: ' || coalesce(expected, '<null>') end as detail from tst.results order by n;
select count(*) filter (where got is not distinct from expected) as passed, count(*) filter (where got is distinct from expected) as failed from tst.results;
