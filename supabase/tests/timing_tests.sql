-- Part C (flight timing) tests. Run with supabase/tests/run.sh.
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
-- Expected duration (ms) computed independently of send_message, from the
-- formula in the spec, the config row and the offset helper.
create function tst.expected_ms(p_dist double precision, p_mode text, p_from uuid, p_to uuid, p_city integer, p_scale int default 1)
returns bigint language sql as $f$
  with c as (select * from public.flight_timing_config),
  base as (
    select case p_mode
      when 'standard' then greatest(300, p_dist / 12.0 * 3600)
      else 20 + 580 * sqrt(least(p_dist / 12000.0, 1)) end as s from c
  ),
  off as (select base.s * (1 + public.flight_offset_fraction(p_from, p_to, p_city)) as s from base)
  select round(case when p_scale > 1 then greatest(off.s / p_scale, 10) else off.s end * 1000)::bigint from off;
$f$;
create function tst.reset_caps() returns void language sql as $f$ delete from public.send_limits $f$;

insert into auth.users (id, phone) values
 ('aaaaaaaa-0000-0000-0000-000000000001', '+1'),  -- A: Toronto, normal user
 ('bbbbbbbb-0000-0000-0000-000000000002', '+2'),  -- B: New York, normal user
 ('cccccccc-0000-0000-0000-000000000003', '+3'),  -- C: no city
 ('dddddddd-0000-0000-0000-000000000004', '+4'),  -- D: Los Angeles, dev tester
 ('eeeeeeee-0000-0000-0000-000000000005', '+5'),  -- E: Toronto too (same city)
 ('ffffffff-0000-0000-0000-000000000006', '+6');  -- T: Tokyo, normal user
insert into public.dev_testers (user_id, note) values ('dddddddd-0000-0000-0000-000000000004', 'test');

-- Since D3a (first contact): these tests are about people who already
-- know each other, so make every pair accepted contacts. Strangers,
-- hellos and blocks are covered in first_contact_tests.sql.
insert into public.contacts (user_id, contact_user_id, source, status)
select a.id, b.id, 'manual', 'accepted' from public.users a, public.users b where a.id <> b.id
on conflict do nothing;

\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''
\set D '''dddddddd-0000-0000-0000-000000000004'''
\set E '''eeeeeeee-0000-0000-0000-000000000005'''
\set T '''ffffffff-0000-0000-0000-000000000006'''

select tst.run('authenticated', :A, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$);
select tst.run('authenticated', :B, $$select public.set_home_city(5128581, 'New York', 'New York', 'United States', 'US', 40.71427, -74.00597)::text$$);
select tst.run('authenticated', :D, $$select public.set_home_city(5368361, 'Los Angeles', 'California', 'United States', 'US', 34.05223, -118.24368)::text$$);
select tst.run('authenticated', :E, $$select public.set_home_city(6167865, 'Toronto', 'Ontario', 'Canada', 'CA', 43.70011, -79.4163)::text$$);
select tst.run('authenticated', :T, $$select public.set_home_city(1850147, 'Tokyo', 'Tokyo', 'Japan', 'JP', 35.6895, 139.69171)::text$$);

-- 1. Config is server-only
select tst.check('config has exactly one row', (select count(*)::text from public.flight_timing_config), '1');
select tst.check('config constants', (select row(standard_speed_mph, standard_min_sec, express_min_sec, express_max_sec, express_reference_mi, duration_offset_pct, default_distance_mi)::text from public.flight_timing_config), '(12,300,20,600,12000,0.15,500)');
select tst.check('salt generated (32 hex chars)', (select (offset_salt ~ '^[0-9a-f]{32}$')::text from public.flight_timing_config), 'true');
select tst.check('second config row rejected', (select r from (select 1) x, lateral (select tst.run('postgres', null, $$insert into public.flight_timing_config (id, standard_speed_mph, standard_min_sec, express_min_sec, express_max_sec, express_reference_mi, duration_offset_pct, offset_salt, default_distance_mi, dev_time_scale_max, dev_scaled_min_sec) values (false,1,1,1,1,1,0,'x',1,1,1) returning 'x'$$) r) y), 'ERROR: new row for relation "flight_timing_config" violates check constraint "flight_timing_config_id_check"');
select tst.check('authenticated cannot read config (salt)', tst.run('authenticated', :A, $$select offset_salt from public.flight_timing_config$$), 'ERROR: permission denied for table flight_timing_config');
select tst.check('anon cannot read config', tst.run('anon', null, $$select offset_salt from public.flight_timing_config$$), 'ERROR: permission denied for table flight_timing_config');
select tst.check('authenticated cannot change config', tst.run('authenticated', :A, $$update public.flight_timing_config set standard_speed_mph = 1000 returning 'x'$$), 'ERROR: permission denied for table flight_timing_config');
select tst.check('client cannot call flight_base_duration_sec', tst.run('authenticated', :A, $$select public.flight_base_duration_sec(100, 'standard')::text$$), 'ERROR: permission denied for function flight_base_duration_sec');
select tst.check('client cannot call flight_offset_fraction', tst.run('authenticated', :A, $$select public.flight_offset_fraction('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 1)::text$$), 'ERROR: permission denied for function flight_offset_fraction');
select tst.check('client cannot call is_dev_tester', tst.run('authenticated', :A, $$select public.is_dev_tester('dddddddd-0000-0000-0000-000000000004')::text$$), 'ERROR: permission denied for function is_dev_tester');

-- 2. Send options: only the caller's own status
select tst.check('normal user: no Express, no time scale', tst.run('authenticated', :A, $$select row(o.*)::text from public.get_send_options() o$$), '(f,f,f)');
select tst.check('dev tester: Express and time scale', tst.run('authenticated', :D, $$select row(o.*)::text from public.get_send_options() o$$), '(t,t,t)');
select tst.check('anon cannot call get_send_options', tst.run('anon', null, $$select row(o.*)::text from public.get_send_options() o$$), 'ERROR: permission denied for function get_send_options');

-- 3. Standard timing
select tst.check('A->B Toronto-NY standard = 345.18 mi / 12 mph ± offset', tst.run('authenticated', :A, format($$select ((public.send_message(%L, 'typed', 'x')).duration_ms = %s)::text$$, :B, tst.expected_ms(public.geo_distance_miles(43.70011, -79.4163, 40.71427, -74.00597), 'standard', :A, :B, 6167865))), 'true');
select tst.check('A->B row is standard, no time scale', (select row(delivery_mode, dev_time_scale)::text from public.messages where sender_id = :A and recipient_id = :B), '(standard,)');
select tst.check('A->B within ±15% of 28.77 h', (select (abs(duration_ms / 3600000.0 - 345.1789 / 12) <= 345.1789 / 12 * 0.15)::text from public.messages where sender_id = :A and recipient_id = :B), 'true');
select tst.check('same pair again: same duration (fixed offset, cannot be averaged)', tst.run('authenticated', :A, format($$select ((public.send_message(%L, 'typed', 'y')).duration_ms = %s)::text$$, :B, (select duration_ms from public.messages where sender_id = :A and recipient_id = :B limit 1))), 'true');
select tst.reset_caps();
-- visibility does not change timing
select tst.run('authenticated', :B, $$select public.set_location_visibility('city')::text$$);
select tst.check('recipient visibility change: same duration', tst.run('authenticated', :A, format($$select ((public.send_message(%L, 'typed', 'z')).duration_ms = %s)::text$$, :B, (select duration_ms from public.messages where sender_id = :A and recipient_id = :B limit 1))), 'true');
select tst.check('D->B LA-NY standard sends', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x')).delivery_mode$$, :B)), 'standard');
select tst.check('LA-NY standard = 8.5 days before offset (no cap)', (select round((duration_ms / 86400000.0 / (1 + public.flight_offset_fraction(:D, :B, 5368361)))::numeric, 1)::text from public.messages where sender_id = :D and delivery_mode = 'standard' and dev_time_scale is null), '8.5');
select tst.check('T->B Tokyo-NY standard: weeks, beyond int32 ms range ok', tst.run('authenticated', :T, format($$select ((public.send_message(%L, 'typed', 'x')).duration_ms = %s)::text$$, :B, tst.expected_ms(public.geo_distance_miles(35.6895, 139.69171, 40.71427, -74.00597), 'standard', :T, :B, 1850147))), 'true');
select tst.check('Tokyo-NY is 20-27 days', (select (duration_ms / 86400000.0 between 19.9 and 27)::text from public.messages where sender_id = :T), 'true');
select tst.check('A->E same city: 5-minute floor ± offset', tst.run('authenticated', :A, format($$select ((public.send_message(%L, 'typed', 'x')).duration_ms = %s)::text$$, :E, tst.expected_ms(0, 'standard', :A, :E, 6167865))), 'true');
select tst.check('same city lands in 4.25-5.75 min', (select (duration_ms between 255000 and 345000)::text from public.messages where sender_id = :A and recipient_id = :E), 'true');
select tst.reset_caps();
select tst.check('A->C (no city): default 500 mi ± offset', tst.run('authenticated', :A, format($$select ((public.send_message(%L, 'typed', 'x')).duration_ms = %s)::text$$, :C, tst.expected_ms(500, 'standard', :A, :C, 6167865))), 'true');
select tst.check('C->A (sender has no city): seeded with none, default distance', tst.run('authenticated', :C, format($$select ((public.send_message(%L, 'typed', 'x')).duration_ms = %s)::text$$, :A, tst.expected_ms(500, 'standard', :C, :A, null))), 'true');
-- D6 replaced p_pen_color with p_pen_style/p_ink_color/p_fold.
select tst.check('call naming only the content still sends Standard', tst.run('authenticated', :E, format($$select (public.send_message(p_recipient_id => %L, p_content_type => 'typed', p_content_text => 'x', p_content_strokes => null, p_paper_style => null)).delivery_mode$$, :A)), 'standard');

-- 4. Express: dev testers only, enforced server-side
select tst.reset_caps();
select tst.check('normal user cannot send Express', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_delivery_mode => 'express')).id::text$$, :B)), 'ERROR: EXPRESS_NOT_AVAILABLE');
select tst.check('refused Express used no free send', (select coalesce(sum(free_sends_used), 0)::text from public.send_limits where user_id = :A), '0');
select tst.check('unknown delivery mode rejected', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_delivery_mode => 'rocket')).id::text$$, :B)), 'ERROR: INVALID_DELIVERY_MODE');
select tst.check('dev tester D->B Express LA-NY = 20 + 580*sqrt(d/12000) ± offset', tst.run('authenticated', :D, format($$select ((public.send_message(%L, 'typed', 'x', p_delivery_mode => 'express')).duration_ms = %s)::text$$, :B, tst.expected_ms(public.geo_distance_miles(34.05223, -118.24368, 40.71427, -74.00597), 'express', :D, :B, 5368361))), 'true');
select tst.check('Express LA-NY is about 4.7 min before offset', (select round(duration_ms / 1000.0 / (1 + public.flight_offset_fraction(:D, :B, 5368361)))::text from public.messages where sender_id = :D and delivery_mode = 'express'), '282');
select tst.check('Express row marked express', (select count(*)::text from public.messages where sender_id = :D and delivery_mode = 'express'), '1');
select tst.check('Express clamps past 12,000 mi to 600 s base', (select public.flight_base_duration_sec(12450, 'express')::text), '600');
select tst.check('Express at 0 mi = 20 s base', (select public.flight_base_duration_sec(0, 'express')::text), '20');
select tst.check('Standard has no cap: 12,450 mi = 1037.5 h base', (select (public.flight_base_duration_sec(12450, 'standard') / 3600)::text), '1037.5');

-- 5. DEV-ONLY(time-scale): dev testers only, enforced server-side
select tst.reset_caps();
select tst.check('normal user cannot use time scale', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_dev_time_scale => 60)).id::text$$, :B)), 'ERROR: DEV_ONLY: time scale is for dev testers');
select tst.check('normal user cannot use time scale with Express either', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_delivery_mode => 'express', p_dev_time_scale => 60)).id::text$$, :B)), 'ERROR: EXPRESS_NOT_AVAILABLE');
select tst.check('refused time scale used no free send', (select coalesce(sum(free_sends_used), 0)::text from public.send_limits where user_id = :A), '0');
select tst.check('normal user may pass time scale 1 (no-op)', tst.run('authenticated', :A, format($$select (public.send_message(%L, 'typed', 'x', p_dev_time_scale => 1)).dev_time_scale::text$$, :B)), '<null>');
select tst.check('normal user cannot UPDATE duration/time scale directly (no grant since step 9)', tst.run('authenticated', :A, $$with u as (update public.messages set duration_ms = 1, dev_time_scale = 1000 where sender_id = auth.uid() returning 1) select count(*)::text from u$$), 'ERROR: permission denied for table messages');
select tst.check('no message has duration 1 ms', (select count(*)::text from public.messages where duration_ms = 1), '0');
select tst.check('normal user cannot insert a message directly', tst.run('authenticated', :A, $$insert into public.messages (sender_id, recipient_id, content_type, duration_ms) values (auth.uid(), 'bbbbbbbb-0000-0000-0000-000000000002', 'typed', 1) returning 'x'$$), 'ERROR: permission denied for table messages');
select tst.check('dev tester 8.5-day flight x1440 ~ 8.5 minutes', tst.run('authenticated', :D, format($$select ((public.send_message(%L, 'typed', 'x', p_dev_time_scale => 1440)).duration_ms = %s)::text$$, :B, tst.expected_ms(public.geo_distance_miles(34.05223, -118.24368, 40.71427, -74.00597), 'standard', :D, :B, 5368361, 1440))), 'true');
select tst.check('scaled row records dev_time_scale', (select string_agg(dev_time_scale::text, ',') from public.messages where sender_id = :D and dev_time_scale is not null), '1440');
select tst.check('scaled flight floors at 10 s', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x', p_delivery_mode => 'express', p_dev_time_scale => 100000)).duration_ms::text$$, :B)), '10000');
select tst.reset_caps();
select tst.check('time scale 0 rejected', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x', p_dev_time_scale => 0)).id::text$$, :B)), 'ERROR: DEV_ONLY: time scale must be between 1 and 100000');
select tst.check('time scale above max rejected', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x', p_dev_time_scale => 100001)).id::text$$, :B)), 'ERROR: DEV_ONLY: time scale must be between 1 and 100000');
delete from public.dev_testers where user_id = :D;
select tst.check('removed from dev_testers: Express refused', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x', p_delivery_mode => 'express')).id::text$$, :B)), 'ERROR: EXPRESS_NOT_AVAILABLE');
select tst.check('removed from dev_testers: time scale refused', tst.run('authenticated', :D, format($$select (public.send_message(%L, 'typed', 'x', p_dev_time_scale => 60)).id::text$$, :B)), 'ERROR: DEV_ONLY: time scale is for dev testers');
select tst.check('removed from dev_testers: options now (f,f,f)', tst.run('authenticated', :D, $$select row(o.*)::text from public.get_send_options() o$$), '(f,f,f)');

-- 6. Offset distribution: within ±15%, spread across the range, centred
select tst.check('offset in [-0.15, 0.15], spread, mean ~0 over 20k pairs', (
  select (min(f) >= -0.15 and max(f) <= 0.15 and min(f) < -0.149 and max(f) > 0.149 and abs(avg(f)) < 0.005)::text
  from (select public.flight_offset_fraction(gen_random_uuid(), gen_random_uuid(), g) f from generate_series(1, 20000) g) s), 'true');
select tst.check('offset changes with sender city', (select (public.flight_offset_fraction(:A, :B, 6167865) <> public.flight_offset_fraction(:A, :B, 6077243))::text), 'true');
select tst.check('offset differs by direction', (select (public.flight_offset_fraction(:A, :B, 6167865) <> public.flight_offset_fraction(:B, :A, 6167865))::text), 'true');

-- 7. Landing still works for long flights
select tst.check('sweep does not land a multi-day flight early', (select count(*)::text from public.sweep_landed_messages() s where s.sender_id = :T), '0');
update public.messages set departed_at = now() - make_interval(secs => duration_ms / 1000.0) - interval '1 second' where sender_id = :T;
select tst.check('sweep lands it once due', (select count(*)::text from public.sweep_landed_messages() s where s.sender_id = :T), '1');
select tst.check('non-participant cannot land a flight', tst.run('authenticated', :A, format($$select (public.land_message(%L)).status$$, (select id from public.messages where sender_id = :D and dev_time_scale is null and delivery_mode = 'standard' limit 1))), 'ERROR: not authorized');
select tst.check('participant land_message early -> NOT_YET_LANDED', tst.run('authenticated', :B, format($$select (public.land_message(%L)).status$$, (select id from public.messages where sender_id = :D and dev_time_scale is null and delivery_mode = 'standard' limit 1))), 'ERROR: NOT_YET_LANDED');

\set QUIET off
select n, case when got = expected then 'PASS' else 'FAIL' end as result, name, case when got = expected then '' else 'got: ' || got || '  expected: ' || expected end as detail from tst.results order by n;
select count(*) filter (where got = expected) as passed, count(*) filter (where got <> expected) as failed from tst.results;
